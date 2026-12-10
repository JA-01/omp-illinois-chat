/**
 * Talks to the real Illinois Chat API. Runs only with ILLINOIS_CHAT_LIVE=1 and
 * ILLINOIS_CHAT_API_KEY / ILLINOIS_CHAT_CHATBOT set (`bun run test:live`); the cap test
 * alone generates 8192 tokens, about 90 seconds.
 */
import { describe, expect, it } from "bun:test";
import type { AssistantMessage, Context, Tool } from "@oh-my-pi/pi-ai";
import { API_KEY_ENV, CHATBOT_ENV, parseConnection } from "../../src/config";
import { DEFAULT_MODEL_ID, fetchEnabledModelIds } from "../../src/models";
import { streamIllinoisChat } from "../../src/stream";
import { makeModel } from "../helpers";

const enabled = process.env.ILLINOIS_CHAT_LIVE === "1" && !!process.env[API_KEY_ENV] && !!process.env[CHATBOT_ENV];

async function ask(context: Context): Promise<AssistantMessage> {
	return streamIllinoisChat(makeModel(DEFAULT_MODEL_ID), context, { apiKey: process.env[API_KEY_ENV] }).result();
}

const text = (message: AssistantMessage) =>
	message.content.map(block => (block.type === "text" ? block.text : "")).join("");

const user = (content: string, extra: Partial<Context> = {}): Context => ({
	systemPrompt: ["You are a concise assistant."],
	messages: [{ role: "user", content, timestamp: Date.now() }],
	...extra,
});

describe.skipIf(!enabled)("live Illinois Chat", () => {
	it("lists the chatbot's models", async () => {
		const ids = await fetchEnabledModelIds(parseConnection(process.env[API_KEY_ENV]));
		expect(ids).toContain(DEFAULT_MODEL_ID);
	});

	it("answers with reasoning and keeps a closing number", async () => {
		const message = await ask(user("What is 928*99? Reply with the number only."));
		expect(message.stopReason).toBe("stop");
		expect(message.content.some(block => block.type === "thinking")).toBe(true);
		expect(text(message)).toContain("91872");
		expect(message.usage.output).toBeGreaterThan(0);
	});

	it("calls a tool through the in-band dialect", async () => {
		const tools = [
			{
				name: "read_file",
				description: "Read a file from the workspace",
				parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
			},
		] as unknown as Tool[];
		const message = await ask(user("Read package.json with the read_file tool.", { tools }));
		expect(message.stopReason).toBe("toolUse");
		expect(message.content.find(block => block.type === "toolCall")).toMatchObject({
			name: "read_file",
			arguments: { path: expect.stringContaining("package.json") },
		});
	});

	it("marks a reply cut by the 8192-token cap", async () => {
		const message = await ask(
			user(
				"I am testing this connection's output limit, so a cut-off reply is expected. Keep your reasoning to one sentence. Then write the English words for every integer from 1 to 9000 in order, one per line, nothing else, never skipping a line.",
			),
		);
		expect(message.stopReason).toBe("length");
	}, 600_000);
});
