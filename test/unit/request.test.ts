import { describe, expect, it } from "bun:test";
import type { Context } from "@oh-my-pi/pi-ai";
import { toChatMessages } from "../../src/request";

const context = (messages: unknown[], systemPrompt?: string[]) => ({ systemPrompt, messages }) as unknown as Context;

describe("toChatMessages", () => {
	it("folds the system prompt and transport notes into the first user message", () => {
		const [first] = toChatMessages(context([{ role: "user", content: "hi" }], ["Be terse.", ""]));
		expect(first!.role).toBe("user");
		expect(first!.content).toStartWith("<system_prompt>\nBe terse.\n\n");
		expect(first!.content).toContain("<User Query>");
		expect(first!.content).toContain("square bracket right after a number and a period");
		expect(first!.content).toContain("</system_prompt>\n\n<transport_note>");
		expect(first!.content).toEndWith("</transport_note>\n\nhi");
	});

	it("merges same-role turns, drops thinking, and writes tool results as user text", () => {
		const messages = toChatMessages(
			context([
				{ role: "user", content: [{ type: "text", text: "look" }, { type: "image", data: "", mimeType: "image/png" }] },
				{ role: "developer", content: "note" },
				{
					role: "assistant",
					content: [
						{ type: "thinking", thinking: "hmm" },
						{ type: "text", text: "Reading." },
						{ type: "toolCall", id: "1", name: "read", arguments: { path: "a" } },
					],
				},
				{ role: "toolResult", toolCallId: "1", toolName: "read", isError: false, content: [{ type: "text", text: "body" }] },
			]),
		);
		expect(messages.map(message => message.role)).toEqual(["user", "assistant", "user"]);
		expect(messages[0]!.content).toEndWith("look\n[image omitted]\n\nnote");
		expect(messages[1]!.content).toBe('Reading.\n[called read {"path":"a"}]');
		expect(messages[2]!.content).toStartWith("<transport_note>");
		expect(messages[2]!.content).toEndWith("</transport_note>\n\n[read result]\nbody");
	});

	it("opens with the notes when the conversation starts with the assistant", () => {
		const messages = toChatMessages(context([{ role: "assistant", content: [{ type: "text", text: "Hello" }] }]));
		expect(messages.map(message => message.role)).toEqual(["user", "assistant"]);
	});
});
