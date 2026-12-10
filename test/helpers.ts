import type { Api, AssistantMessage, AssistantMessageEvent, Context, Model, SimpleStreamOptions } from "@oh-my-pi/pi-ai";
import { buildModel } from "@oh-my-pi/pi-catalog/build";
import { catalogModel, serverOutputCap } from "../src/models";
import { streamIllinoisChat } from "../src/stream";

/** The model omp builds from the provider's registration (the catalog resolves its tokenizer). */
export function makeModel(id = "Qwen/Qwen3.6-27B"): Model<Api> {
	const entry = catalogModel(id);
	return buildModel({
		id,
		name: entry.name,
		api: "illinois-chat-api",
		provider: "illinois-chat",
		baseUrl: "https://chat.illinois.edu",
		reasoning: entry.reasoning,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: entry.contextWindow,
		maxTokens: serverOutputCap(entry) ?? 32_768,
	});
}

export const API_KEY = `uc_${"0".repeat(32)}`;

/** The credential string `/login` stores, aimed at a local server. */
export function credential(baseUrl: string, chatbot = "test-bot"): string {
	return JSON.stringify({ apiKey: API_KEY, chatbot, baseUrl });
}

export interface ChatRequest {
	body: Record<string, unknown> & { messages: { role: string; content: string }[] };
	headers: Headers;
}

export interface FakeServer {
	url: string;
	requests: ChatRequest[];
	stop(): void;
}

/** A local stand-in for the Chat API: `reply` answers each POST to /api/chat-api/chat. */
export function fakeServer(reply: (request: ChatRequest) => Response | Promise<Response>): FakeServer {
	const requests: ChatRequest[] = [];
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const chat: ChatRequest = { body: (await request.json()) as ChatRequest["body"], headers: request.headers };
			requests.push(chat);
			return reply(chat);
		},
	});
	return {
		url: server.url.origin,
		requests,
		stop: () => server.stop(true),
	};
}

/** A raw-text reply streamed in `chunk`-character pieces, as the server writes it. */
export function textReply(text: string, chunk = 7): Response {
	const encoder = new TextEncoder();
	return new Response(
		new ReadableStream({
			start(controller) {
				for (let i = 0; i < text.length; i += chunk) controller.enqueue(encoder.encode(text.slice(i, i + chunk)));
				controller.close();
			},
		}),
		{ headers: { "Content-Type": "text/event-stream" } },
	);
}

export const userContext = (text = "hi", extra: Partial<Context> = {}): Context => ({
	systemPrompt: ["You are a coding agent."],
	messages: [{ role: "user", content: text, timestamp: 0 }],
	...extra,
});

/** Runs one request through the provider and returns every event and the final message. */
export async function run(
	baseUrl: string,
	context: Context,
	options: Partial<SimpleStreamOptions> = {},
	model = makeModel(),
): Promise<{ events: AssistantMessageEvent[]; message: AssistantMessage }> {
	const stream = streamIllinoisChat(model, context, { apiKey: credential(baseUrl), ...options });
	const events: AssistantMessageEvent[] = [];
	for await (const event of stream) events.push(event);
	const last = events.at(-1);
	if (last?.type === "done") return { events, message: last.message };
	if (last?.type === "error") return { events, message: last.error };
	throw new Error(`stream ended with ${last?.type}`);
}
