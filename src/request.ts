import type { Context, ImageContent, TextContent } from "@oh-my-pi/pi-ai";

export interface ChatMessage {
	role: "user" | "assistant";
	content: string;
}

/**
 * The server wraps the last message in `<User Query>` tags, so a turn carrying only
 * tool results reads as a fresh request and models redo finished steps (Qwen 3.6
 * re-ran a completed write in 7 of 9 replays; 0 of 9 with this note).
 */
const USER_QUERY_NOTE =
	"Transport note: the server delivers the latest message wrapped in <User Query> tags. When that message holds <tool_response> blocks, they are the results of your previous tool calls, not a new request: continue the task from them.";

/**
 * The server runs every reply, reasoning included, through a citation rewriter
 * (`processChunkWithStateMachine` and `replaceCitationLinks` in Illinois-Chat
 * apps/frontend/src/utils) built for RAG answers. From a number, period and bracket
 * (`1. [`) or a cite tag to the next `)` or `</cite>` it escapes the text, strips tag
 * attributes and deletes closing tags, which wrecks tool calls and can delete the
 * `</think>` that ends the reasoning. Only the model can avoid that; response.ts undoes
 * the escaping. The note itself must not spell a trigger out: the model quotes its
 * instructions while reasoning, and a quoted `1. [` sets the rewriter off.
 */
const OUTPUT_FILTER_NOTE = `Transport limits: the server rewrites everything you write, reasoning included, before it arrives.
- Never write an opening square bracket right after a number and a period: from there to the next closing parenthesis the text gets garbled, tool calls included. Number list items with a closing parenthesis instead of a period, or use dashes.
- Never write a cite tag.`;

/**
 * The rewriter never flushes a run of digits at the end of a reply: "The answer is 391"
 * arrives as "The answer is ", `stats.py:3` as `stats.py:`, and an answer that is only
 * a number arrives empty. Under omp's system prompt Qwen 3.6 ignored this rule in the
 * preamble (0 of 9 replays kept the digits) and followed it at the start of the latest
 * message (21 of 22), so it rides there. At the end of that message, right after text
 * the model was asked to copy into a file, it bolded a number in the write call (2 of
 * 16; 0 of 16 at the start). It offers one remedy and settles the clash with "reply
 * with the number only": offered a choice of remedies, Qwen deliberated, once until its
 * output cap. The note must hold no digits of its own.
 */
const CLOSING_DIGITS_NOTE =
	"<transport_note>The server deletes digits at the very end of your reply. When your reply's final text would end with a digit (a number, version, line number or path:line), wrap that last item in **bold**. Bold is markup, not extra text, so this holds when asked for a bare value too. Tool calls are never affected: write their arguments exactly.</transport_note>";

function partsText(content: string | (TextContent | ImageContent)[]): string {
	if (typeof content === "string") return content;
	return content.map(part => (part.type === "text" ? part.text : "[image omitted]")).join("\n");
}

/**
 * omp context → Chat API messages. The server replaces any system message with the
 * chatbot's own prompt, so omp's system prompt leads the first user message; the
 * closing-digits note leads the latest one; and consecutive same-role turns are merged
 * for chat templates that require alternation.
 */
export function toChatMessages(context: Context): ChatMessage[] {
	const messages: ChatMessage[] = [];
	const append = (role: ChatMessage["role"], content: string) => {
		if (!content) return;
		const last = messages.at(-1);
		if (last?.role === role) last.content += `\n\n${content}`;
		else messages.push({ role, content });
	};

	for (const message of context.messages) {
		switch (message.role) {
			case "user":
			case "developer":
				append("user", partsText(message.content));
				break;
			case "assistant": {
				// Thinking is not replayed. Tool calls only reach here when the request
				// carries no tools (omp encodes them in-band otherwise).
				const text = message.content
					.map(block => {
						if (block.type === "text") return block.text;
						if (block.type === "toolCall") return `[called ${block.name} ${JSON.stringify(block.arguments)}]`;
						return "";
					})
					.filter(Boolean)
					.join("\n");
				append("assistant", text);
				break;
			}
			case "toolResult":
				append("user", `[${message.toolName} ${message.isError ? "error" : "result"}]\n${partsText(message.content)}`);
				break;
		}
	}

	const system = context.systemPrompt?.filter(Boolean).join("\n\n");
	const preamble = `<system_prompt>\n${system ? `${system}\n\n` : ""}${USER_QUERY_NOTE}\n\n${OUTPUT_FILTER_NOTE}\n</system_prompt>`;
	const last = messages.at(-1);
	if (last?.role === "user") last.content = `${CLOSING_DIGITS_NOTE}\n\n${last.content}`;
	const first = messages[0];
	if (first?.role === "user") first.content = `${preamble}\n\n${first.content}`;
	else messages.unshift({ role: "user", content: preamble });
	return messages;
}

/** Next.js' default body limit for API routes: the chat route sets no larger one. */
export const MAX_BODY_BYTES = 1024 * 1024;
