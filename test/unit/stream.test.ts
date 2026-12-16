import { afterEach, describe, expect, it } from "bun:test";
import type { Tool } from "@oh-my-pi/pi-ai";
import * as AIError from "@oh-my-pi/pi-ai/error";
import { countTokens, Encoding } from "@oh-my-pi/pi-natives";
import { RETRIEVAL_OFF_GROUP } from "../../src/config";
import { API_KEY, type ChatRequest, type FakeServer, fakeServer, makeModel, run, textReply, userContext } from "../helpers";

let server: FakeServer | undefined;
afterEach(() => server?.stop());

function serve(reply: (request: ChatRequest) => Response) {
	server = fakeServer(reply);
	return server;
}

/** `n` Qwen 3.6 tokens of text. */
function tokens(n: number): string {
	const text = `word${" word".repeat(n - 1)}`;
	expect(countTokens(text, Encoding.Qwen3)).toBe(n);
	return text;
}

const blocks = (message: { content: { type: string }[] }) =>
	Object.fromEntries(message.content.map(block => [block.type, block])) as Record<string, any>;

describe("request", () => {
	it("sends the body the Chat API expects", async () => {
		const { url, requests } = serve(() => textReply("ok"));
		await run(url, userContext("hello"), { sessionId: "01a25d54-a973-73bc-8afd-33df785f80f3" });
		const [{ body, headers }] = requests as [(typeof requests)[number]];
		expect(body).toMatchObject({
			model: "Qwen/Qwen3.6-27B",
			course_name: "test-bot",
			api_key: API_KEY,
			stream: true,
			temperature: 0.6,
			doc_groups: [RETRIEVAL_OFF_GROUP],
			conversation_id: "01a25d54-a973-73bc-8afd-33df785f80f3",
		});
		expect(body.messages).toHaveLength(1);
		expect(body.messages[0]!.content).toStartWith("<system_prompt>\nYou are a coding agent.");
		expect(body.messages[0]!.content).toContain("</system_prompt>\n\n<transport_note>");
		expect(body.messages[0]!.content).toEndWith("</transport_note>\n\nhello");
		expect(headers.get("accept-encoding")).toBe("identity");
	});

	it("keeps the temperature inside the API's 0-1 range", async () => {
		const { url, requests } = serve(() => textReply("ok"));
		await run(url, userContext(), { temperature: 1.7 });
		expect(requests[0]!.body.temperature).toBe(1);
	});

	it("refuses a body over 1 MB without sending it, as a context overflow", async () => {
		const { url, requests } = serve(() => textReply("ok"));
		const { message } = await run(url, userContext("x".repeat(1_100_000)));
		expect(requests).toHaveLength(0);
		expect(message.stopReason).toBe("error");
		expect(AIError.is(message.errorId, AIError.Flag.ContextOverflow)).toBe(true);
	});
});

describe("reply", () => {
	it("splits reasoning from the answer", async () => {
		const { url } = serve(() => textReply("<think>Plan the reply.</think>\n\nHello **391**", 3));
		const { message } = await run(url, userContext());
		expect(message.stopReason).toBe("stop");
		expect(blocks(message).thinking.thinking).toBe("Plan the reply.");
		expect(blocks(message).text.text).toBe("Hello **391**");
	});

	it("undoes the citation rewriter's escaping", async () => {
		// What the server sends for the answer "Steps: 1. [x] if (a < b && c) done": from
		// `1. [` to the next `)` the text went through sanitize-html.
		const received = "<think>Plan.</think>\n\nSteps: 1. [x] if (a &lt; b &amp;&amp; c) done";
		const { url } = serve(() => textReply(received, 5));
		const { message } = await run(url, userContext());
		expect(blocks(message).thinking.thinking).toBe("Plan.");
		expect(blocks(message).text.text).toBe("Steps: 1. [x] if (a < b && c) done");
	});

	it("fails a reply whose </think> the rewriter deleted, as retryable", async () => {
		// Reasoning "Check 1. [x] list", answer "Result (ok).": the span from `1. [` to `)`
		// held the server's own `</think>`, which sanitize-html deleted.
		const { url } = serve(() => textReply("<think>Check 1. [x] list\n\nResult (ok)."));
		const { message } = await run(url, userContext());
		expect(message.stopReason).toBe("error");
		expect(message.errorMessage).toContain("dropped the end");
		expect(AIError.is(message.errorId, AIError.Flag.Transient)).toBe(true);
	});

	it("reports usage in the model's tokens", async () => {
		const { url } = serve(() => textReply(`<think>${tokens(100)}</think>\n\n${tokens(50)}`));
		const { message } = await run(url, userContext());
		expect(message.usage.output).toBe(151);
		expect(message.usage.input).toBeGreaterThan(100);
	});

	it("marks a reply that spent the 8192-token output cap as cut", async () => {
		const { url } = serve(() => textReply(`<think>${tokens(1584)}</think>\n\n${tokens(6606)}`, 4096));
		const { message } = await run(url, userContext());
		expect(message.stopReason).toBe("length");
	});

	it("lets a long reply that ended on its own stand", async () => {
		const { url } = serve(() => textReply(`<think>${tokens(1411)}</think>\n\n${tokens(5565)}`, 4096));
		const { message } = await run(url, userContext());
		expect(message.stopReason).toBe("stop");
	});

	it("marks a reply that stops inside a tool call as cut", async () => {
		const { url } = serve(() => textReply('Reading it.\n<invoke name="read"><parameter name="path">a.ts'));
		const { message } = await run(url, userContext());
		expect(message.stopReason).toBe("length");
	});

	it("fails a reply the server aborted while thinking, as retryable", async () => {
		const { url } = serve(() => textReply("<think>still going"));
		const { message } = await run(url, userContext());
		expect(message.stopReason).toBe("error");
		expect(AIError.is(message.errorId, AIError.Flag.Transient)).toBe(true);
	});

	it("fails an empty reply", async () => {
		const { url } = serve(() => textReply(""));
		const { message } = await run(url, userContext());
		expect(message.stopReason).toBe("error");
		expect(AIError.is(message.errorId, AIError.Flag.EmptyResponse)).toBe(true);
	});

	it("reads an empty reply to a prompt over the window as a context overflow", async () => {
		const { url } = serve(() => textReply(""));
		const { message } = await run(url, userContext(tokens(40_000)), {}, makeModel("Qwen/Qwen2.5-VL-32B-Instruct"));
		expect(AIError.is(message.errorId, AIError.Flag.ContextOverflow)).toBe(true);
	});
});

describe("tools", () => {
	const tools = [
		{
			name: "read",
			description: "Read a file",
			parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
		},
	] as unknown as Tool[];

	it("turns an in-band call into a tool call", async () => {
		const { url, requests } = serve(() =>
			textReply('<think>Read it.</think>\n\n<invoke name="read"><parameter name="path">a.ts</parameter></invoke>'),
		);
		const { message } = await run(url, userContext("open a.ts", { tools }));
		expect(message.stopReason).toBe("toolUse");
		expect(blocks(message).toolCall).toMatchObject({ name: "read", arguments: { path: "a.ts" } });
		expect(requests[0]!.body.messages[0]!.content).toContain("<invoke");
	});

	it("restores escaping inside a call's arguments", async () => {
		// `1. [` opened a span that closed at the `)` inside the same argument.
		const received =
			'<invoke name="read"><parameter name="path">notes 1. [a] x &lt; y (z).md</parameter></invoke>';
		const { url } = serve(() => textReply(received));
		const { message } = await run(url, userContext("go", { tools }));
		expect(blocks(message).toolCall).toMatchObject({ name: "read", arguments: { path: "notes 1. [a] x < y (z).md" } });
	});

	it("fails a call whose attributes the rewriter stripped", async () => {
		// Sent: 'Steps 1. [x] read <invoke name="read"><parameter name="path">f(a).ts</parameter></invoke>'.
		const received = "Steps 1. [x] read &lt;invoke&gt;&lt;parameter&gt;f(a).ts</parameter></invoke>";
		const { url } = serve(() => textReply(received));
		const { message } = await run(url, userContext("go", { tools }));
		expect(message.stopReason).toBe("error");
		expect(AIError.is(message.errorId, AIError.Flag.MalformedFunctionCall)).toBe(true);
	});

	it("fails a call whose closing tags the rewriter deleted, rather than calling it cut", async () => {
		// Sent: '<invoke name="edit"><parameter name="text">1. [ ] item</parameter></invoke>\nDone (all).'
		const received = '<invoke name="edit"><parameter name="text">1. [ ] item\nDone (all).';
		const { url } = serve(() => textReply(received));
		const { message } = await run(url, userContext("go", { tools }));
		expect(message.stopReason).toBe("error");
		expect(AIError.is(message.errorId, AIError.Flag.MalformedFunctionCall)).toBe(true);
	});
});

describe("errors", () => {
	const json = (status: number, body: unknown) => Response.json(body, { status });

	it("names the enabled models when the chatbot lacks the requested one", async () => {
		const { url } = serve(() =>
			json(400, {
				error: "The requested model 'Qwen/Qwen3.6-27B' is not available in this project. It has likely been restricted by the project's admins. You can enable this model on the admin page here: https://uiuc.chat/test-bot/dashboard. These models are available to use: gpt-oss:20b, gemma3:27b",
			}),
		);
		const { message } = await run(url, userContext());
		expect(message.errorMessage).toContain("enables: gpt-oss:20b, gemma3:27b");
		expect(message.errorMessage).toContain(`${url}/test-bot/dashboard`);
	});

	it("classifies a rejected key as an auth failure", async () => {
		const { url } = serve(() => json(403, { error: "Invalid API key" }));
		const { message } = await run(url, userContext());
		expect(AIError.is(message.errorId, AIError.Flag.AuthFailed)).toBe(true);
	});

	it("explains the edit-access rule on other 403s", async () => {
		const { url } = serve(() => json(403, { error: "You do not have permission to perform this action" }));
		const { message } = await run(url, userContext());
		expect(message.errorMessage).toContain("chatbots the key's owner can edit");
	});

	it("explains an unknown chatbot", async () => {
		const { url } = serve(() => json(404, { error: "Course metadata not found" }));
		const { message } = await run(url, userContext());
		expect(message.errorMessage).toContain('no chatbot named "test-bot"');
	});

	it("treats gateway timeouts as transient", async () => {
		const { url } = serve(() => new Response("<html><h1>504 Gateway Time-out</h1></html>", { status: 504 }));
		const { message } = await run(url, userContext());
		expect(AIError.is(message.errorId, AIError.Flag.Transient)).toBe(true);
		expect(message.errorMessage).toContain("504 Gateway Time-out");
	});
});
