import {
	type Api,
	type AssistantMessage,
	type Context,
	type Model,
	resolveApiKeyOnce,
	type SimpleStreamOptions,
	type TextContent,
	type ThinkingContent,
} from "@oh-my-pi/pi-ai";
import { AssistantMessageEventStream } from "@oh-my-pi/pi-ai/utils/event-stream";
import { encodeInbandToolHistory, renderInbandToolPrompt, wrapInbandToolStream } from "@oh-my-pi/pi-ai/dialect";
import * as AIError from "@oh-my-pi/pi-ai/error";
import { type Connection, docGroups, parseConnection } from "./config";
import { httpError, IllinoisChatError } from "./errors";
import { catalogModel, serverOutputCap } from "./models";
import { MAX_BODY_BYTES, toChatMessages } from "./request";
import { ReplyParser, REWRITER_SPAN } from "./response";
import { reachedOutputCap, TokenCounter } from "./tokens";

/**
 * The API has no tool-call channel, and the vLLM backend's tool parser swallows
 * `<tool_call>` text without returning it. Tools therefore ride omp's generic XML
 * in-band dialect (`<invoke name="…">`), which no backend parser claims.
 */
const TOOL_DIALECT = "xml";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Qwen's guidance for its thinking mode is temperature 0.6 and never near-greedy decoding,
 * which loops; the server falls back to 0.1 when a request names none.
 */
const QWEN_THINKING_TEMPERATURE = 0.6;

const INVOKE_OPEN = /<(?:\w+:)?invoke\b/g;
const INVOKE_CLOSE = /<\/(?:\w+:)?invoke>/g;
/** A tool call whose attributes the citation rewriter stripped: `<invoke name="x">` became `<invoke>`. */
const STRIPPED_TOOL_CALL = /<(?:\w+:)?(?:invoke|parameter)>/;

function lastMatchIndex(text: string, pattern: RegExp): number {
	let last = -1;
	for (const match of text.matchAll(pattern)) last = match.index;
	return last;
}

/**
 * Builds the request body, without the key so `onPayload` hooks never see it. The
 * temperature is clamped to the API's 0–1 range (it rejects other values with a 400).
 */
function buildPayload(model: Model<Api>, context: Context, connection: Connection, options?: SimpleStreamOptions) {
	const catalog = catalogModel(model.id);
	const temperature =
		options?.temperature !== undefined
			? Math.min(1, Math.max(0, options.temperature))
			: catalog.runner === "vllm" && catalog.reasoning
				? QWEN_THINKING_TEMPERATURE
				: undefined;
	const sessionId = options?.sessionId;
	return {
		model: model.id,
		messages: toChatMessages(context),
		course_name: connection.chatbot,
		stream: true,
		...(temperature !== undefined && { temperature }),
		doc_groups: docGroups(),
		// Groups one omp session into one conversation in the chatbot's history.
		...(sessionId && UUID_RE.test(sessionId) && { conversation_id: sessionId }),
	};
}

/** One Chat API request, streamed as canonical omp events (text and `<think>` reasoning). */
function streamReply(
	model: Model<Api>,
	context: Context,
	options: SimpleStreamOptions | undefined,
	signal: AbortSignal | undefined,
): AssistantMessageEventStream {
	const stream = new AssistantMessageEventStream();
	const output: AssistantMessage = {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: Date.now(),
	};

	// Block bookkeeping for the canonical start/delta/end event triplets.
	let open: { index: number; kind: "text" | "thinking" } | undefined;
	const closeBlock = () => {
		if (!open) return;
		const block = output.content[open.index] as TextContent | ThinkingContent;
		if (block.type === "text") {
			stream.push({ type: "text_end", contentIndex: open.index, content: block.text, partial: output });
		} else {
			stream.push({ type: "thinking_end", contentIndex: open.index, content: block.thinking, partial: output });
		}
		open = undefined;
	};
	const emit = (kind: "text" | "thinking", delta: string) => {
		if (!delta) return;
		if (open?.kind !== kind) {
			closeBlock();
			const index = output.content.length;
			output.content.push(kind === "text" ? { type: "text", text: "" } : { type: "thinking", thinking: "" });
			open = { index, kind };
			stream.push({ type: kind === "text" ? "text_start" : "thinking_start", contentIndex: index, partial: output });
		}
		const block = output.content[open.index] as TextContent | ThinkingContent;
		if (block.type === "text") block.text += delta;
		else block.thinking += delta;
		stream.push({
			type: kind === "text" ? "text_delta" : "thinking_delta",
			contentIndex: open.index,
			delta,
			partial: output,
		});
	};
	const joined = (type: "text" | "thinking") =>
		output.content
			.map(block => (block.type === "text" && type === "text" ? block.text : block.type === "thinking" && type === "thinking" ? block.thinking : ""))
			.join("");

	void (async () => {
		try {
			stream.push({ type: "start", partial: output });
			const connection = parseConnection(await resolveApiKeyOnce(options?.apiKey, signal));
			const counter = new TokenCounter(model);
			const limits = { id: model.id, contextWindow: model.contextWindow ?? catalogModel(model.id).contextWindow };

			let payload: Record<string, unknown> = buildPayload(model, context, connection, options);
			const replaced = await options?.onPayload?.(payload, model, signal);
			if (replaced !== undefined) payload = replaced as Record<string, unknown>;
			const messages = payload.messages as { content: string }[];
			output.usage.input = messages.reduce((sum, message) => sum + counter.count(message.content), 0);

			const body = JSON.stringify({ ...payload, api_key: connection.apiKey });
			const bytes = Buffer.byteLength(body);
			if (bytes > MAX_BODY_BYTES) {
				throw new IllinoisChatError(
					`The request is ${bytes} bytes; Illinois Chat accepts at most ${MAX_BODY_BYTES} bytes per request.`,
					413,
					AIError.Flag.ContextOverflow,
				);
			}

			const response = await fetch(`${connection.baseUrl}/api/chat-api/chat`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					...model.headers,
					...options?.headers,
					// A gzip-encoded reply is buffered whole on the server, so nothing streams
					// and a reply still generating after ~60 s is reset by an idle timeout.
					"Accept-Encoding": "identity",
				},
				body,
				signal,
			});
			if (!response.ok || !response.body) {
				output.errorStatus = response.status;
				throw httpError(response.status, await response.text(), connection, limits, output.usage.input);
			}

			const parser = new ReplyParser(emit);
			const decoder = new TextDecoder();
			for await (const chunk of response.body) parser.push(decoder.decode(chunk, { stream: true }));
			parser.end(decoder.decode());
			closeBlock();

			const thinking = joined("thinking");
			const text = joined("text");
			output.usage.output = counter.count(text) + (thinking ? counter.count(thinking) + 1 : 0);
			output.usage.totalTokens = output.usage.input + output.usage.output;

			const cap = serverOutputCap(catalogModel(model.id));
			const capped = cap !== undefined && reachedOutputCap(cap, counter, thinking, text);
			// The server closes `<think>` whenever the model stops, at the output cap too. A
			// reply still inside it lost the tag to the citation rewriter, which drops a closing
			// tag inside a `N. [` span, or was aborted by an upstream failure.
			if (parser.thinking && !capped) {
				throw new IllinoisChatError(
					lastMatchIndex(thinking, REWRITER_SPAN) >= 0
						? `Illinois Chat's citation rewriter dropped the end of the ${model.id} reasoning (after \`N. [\` it deletes closing tags such as </think>).`
						: `Illinois Chat aborted the ${model.id} reply while it was still thinking.`,
					undefined,
					AIError.Flag.Transient,
				);
			}
			if (!thinking && !text) {
				// Provider failures after the 200 arrive as an empty stream; the usual cause
				// is a prompt larger than the backend's context window.
				const overflow = output.usage.input > limits.contextWindow;
				throw new IllinoisChatError(
					overflow
						? `Illinois Chat returned an empty response: the prompt is about ${output.usage.input} tokens, over ${model.id}'s ${limits.contextWindow}-token context window.`
						: `Illinois Chat returned an empty response for ${model.id}.`,
					undefined,
					overflow ? AIError.Flag.ContextOverflow : AIError.Flag.EmptyResponse,
				);
			}
			// From `N. [` to the next `)` the rewriter strips tag attributes and deletes
			// closing tags whose opening tag came before the span: a call loses its name, or
			// its `</parameter></invoke>` and so never ends.
			const lastInvoke = lastMatchIndex(text, INVOKE_OPEN);
			const unclosedCall = lastInvoke > lastMatchIndex(text, INVOKE_CLOSE);
			if (
				STRIPPED_TOOL_CALL.test(text) ||
				(unclosedCall && !capped && lastMatchIndex(text, REWRITER_SPAN) > lastInvoke)
			) {
				throw new IllinoisChatError(
					"Illinois Chat's citation rewriter garbled a tool call: from a `N. [` to the next `)` it strips tag attributes and deletes closing tags.",
					undefined,
					AIError.Flag.MalformedFunctionCall,
				);
			}

			// The API gives no finish reason. Marked "length", a reply cut by the output cap
			// gets omp's output-limit handling instead of passing as a complete answer or
			// an unfinished tool call.
			output.stopReason = capped || unclosedCall ? "length" : "stop";
			stream.push({ type: "done", reason: output.stopReason, message: output });
		} catch (error) {
			closeBlock();
			output.stopReason = signal?.aborted ? "aborted" : "error";
			output.errorMessage = error instanceof Error ? error.message : String(error);
			if (output.stopReason === "error") output.errorId = AIError.classify(error, model.api) || undefined;
			if (error instanceof IllinoisChatError && error.status !== undefined) output.errorStatus = error.status;
			stream.push({ type: "error", reason: output.stopReason, error: output });
		} finally {
			stream.end();
		}
	})();

	return stream;
}

/** The provider's `streamSimple`: tools go in-band, as omp's agent loop does for an owned dialect. */
export function streamIllinoisChat(
	model: Model<Api>,
	context: Context,
	options?: SimpleStreamOptions,
): AssistantMessageEventStream {
	const tools = context.tools;
	if (!tools?.length) return streamReply(model, context, options, options?.signal);
	// Catalog in the system prompt, prior calls and results as text, and in-band calls
	// parsed back into toolCall blocks. The abort cuts a model that starts fabricating results.
	const fabricated = new AbortController();
	const signal = options?.signal ? AbortSignal.any([options.signal, fabricated.signal]) : fabricated.signal;
	const inband: Context = {
		...context,
		systemPrompt: [...(context.systemPrompt ?? []), renderInbandToolPrompt(tools, TOOL_DIALECT)],
		messages: encodeInbandToolHistory(context.messages, TOOL_DIALECT, tools),
		tools: undefined,
	};
	return wrapInbandToolStream(streamReply(model, inband, options, signal), tools, TOOL_DIALECT, () =>
		fabricated.abort(),
	);
}
