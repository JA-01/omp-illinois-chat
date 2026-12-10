import { afterEach, describe, expect, it, mock } from "bun:test";
import type { OAuthLoginCallbacks } from "@oh-my-pi/pi-ai";
import * as natives from "@oh-my-pi/pi-natives";
import type { FakeServer } from "../helpers";

// Keep the tests off the real clipboard. The modules under test load after the mock, so
// they are imported dynamically.
const clipboard = mock((_text: string) => {});
mock.module("@oh-my-pi/pi-natives", () => ({ ...natives, copyToClipboard: clipboard }));

const { parseConnection } = await import("../../src/config");
const { CHATBOT_SYSTEM_PROMPT, login } = await import("../../src/login");
const { API_KEY, fakeServer } = await import("../helpers");

let server: FakeServer | undefined;
afterEach(() => {
	server?.stop();
	clipboard.mockReset();
});

function callbacks(answers: string[]) {
	const pages: { url: string; instructions?: string }[] = [];
	const prompts: { message: string; secret?: boolean }[] = [];
	const progress: string[] = [];
	const cb = {
		onAuth: (info: { url: string; instructions?: string }) => pages.push(info),
		onPrompt: async (prompt: { message: string; secret?: boolean }) => {
			prompts.push(prompt);
			return answers.shift() ?? "";
		},
		onProgress: (message: string) => progress.push(message),
	} as unknown as OAuthLoginCallbacks;
	return { cb, pages, prompts, progress };
}

const enables = (models: string) => () =>
	Response.json(
		{ error: `The requested model 'x' is not available in this project. These models are available to use: ${models}` },
		{ status: 400 },
	);

describe("/login", () => {
	it("walks through chatbot, key and prompt page, and stores what the transport reads", async () => {
		server = fakeServer(enables("gpt-oss:20b, Qwen/Qwen3.6-27B"));
		const { cb, pages, prompts } = callbacks([`${server.url}/my-bot/chat`, ` ${API_KEY} `, ""]);
		const credentials = await login.login(cb);

		expect(pages.map(page => page.url)).toEqual([`${server.url}/my-bot/api`, `${server.url}/my-bot/prompt`]);
		expect(prompts[1]!.secret).toBe(true);
		expect(server.requests[0]!.body).toMatchObject({ api_key: API_KEY, course_name: "my-bot" });
		expect(clipboard).toHaveBeenCalledWith(CHATBOT_SYSTEM_PROMPT);
		expect(pages[1]!.instructions).toStartWith("Key accepted. omp can use Qwen/Qwen3.6-27B.");
		expect(pages[1]!.instructions).toContain("on your clipboard");
		expect(pages[1]!.instructions).toContain('"Hide citations in chat responses"');
		expect(parseConnection(login.getApiKey(credentials))).toEqual({
			apiKey: API_KEY,
			chatbot: "my-bot",
			baseUrl: server.url,
		});
	});

	it("shows the system prompt to copy when there is no clipboard", async () => {
		clipboard.mockImplementation(() => {
			throw new Error("no display");
		});
		server = fakeServer(enables("Qwen/Qwen3.6-27B"));
		const { cb, pages, prompts } = callbacks([`${server.url}/my-bot`, API_KEY, "", ""]);
		await login.login(cb);
		expect(prompts[2]!.message).toEndWith(CHATBOT_SYSTEM_PROMPT);
		expect(pages[1]!.instructions).toContain("the text you copied");
		expect(pages[1]!.instructions).not.toContain("clipboard");
	});

	it("suggests the free model when the chatbot lacks it", async () => {
		server = fakeServer(enables("gpt-5"));
		const { cb, pages } = callbacks([`${server.url}/my-bot`, API_KEY, ""]);
		await login.login(cb);
		expect(pages[1]!.instructions).toContain("Turn on the free Qwen 3.6 27B on the LLMs page");
	});

	it("points at the LLMs page when the chatbot has no model omp can use", async () => {
		server = fakeServer(enables("gpt-oss:20b, qwen3:32b"));
		const { cb } = callbacks([`${server.url}/my-bot`, API_KEY]);
		await expect(login.login(cb)).rejects.toThrow(`${server.url}/my-bot/llms`);
	});

	it("rejects a key in the wrong format before asking the server", async () => {
		server = fakeServer(enables("Qwen/Qwen3.6-27B"));
		const { cb } = callbacks(["my-bot", "sk-123"]);
		await expect(login.login(cb)).rejects.toThrow("uc_");
		expect(server.requests).toHaveLength(0);
	});

	it("reports a key the server refuses", async () => {
		server = fakeServer(() => Response.json({ error: "Invalid API key" }, { status: 403 }));
		const { cb } = callbacks([`${server.url}/my-bot`, API_KEY]);
		await expect(login.login(cb)).rejects.toThrow("rejected the API key");
	});
});
