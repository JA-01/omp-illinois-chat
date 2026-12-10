import { afterEach, describe, expect, it } from "bun:test";
import {
	API_KEY_ENV,
	BASE_URL_ENV,
	CHATBOT_ENV,
	DOC_GROUPS_ENV,
	docGroups,
	parseChatbot,
	parseConnection,
	RETRIEVAL_OFF_GROUP,
} from "../../src/config";

const saved = { ...process.env };
afterEach(() => {
	for (const name of [API_KEY_ENV, CHATBOT_ENV, BASE_URL_ENV, DOC_GROUPS_ENV]) {
		if (saved[name] === undefined) delete process.env[name];
		else process.env[name] = saved[name];
	}
});

describe("parseChatbot", () => {
	it("takes a bare name", () => {
		expect(parseChatbot(" my-bot ")).toEqual({ chatbot: "my-bot", baseUrl: "https://chat.illinois.edu" });
	});

	it("takes any URL of the chatbot and keeps a self-hosted origin", () => {
		expect(parseChatbot("https://chat.illinois.edu/my-bot/chat")).toEqual({
			chatbot: "my-bot",
			baseUrl: "https://chat.illinois.edu",
		});
		expect(parseChatbot("http://localhost:3000/lab-bot/dashboard")).toEqual({
			chatbot: "lab-bot",
			baseUrl: "http://localhost:3000",
		});
	});

	it("sends the old uiuc.chat domain to chat.illinois.edu, since redirects drop POST bodies", () => {
		expect(parseChatbot("https://uiuc.chat/my-bot/chat").baseUrl).toBe("https://chat.illinois.edu");
	});

	it("rejects input that names no chatbot", () => {
		expect(() => parseChatbot("https://chat.illinois.edu/")).toThrow();
		expect(() => parseChatbot("a/b")).toThrow();
	});
});

describe("parseConnection", () => {
	it("reads a /login credential", () => {
		const credential = JSON.stringify({ apiKey: "uc_1", chatbot: "bot", baseUrl: "http://localhost:3000" });
		expect(parseConnection(credential)).toEqual({ apiKey: "uc_1", chatbot: "bot", baseUrl: "http://localhost:3000" });
	});

	it("pairs a bare key with the chatbot and host from the environment", () => {
		process.env[CHATBOT_ENV] = "https://chat.illinois.edu/env-bot/chat";
		process.env[BASE_URL_ENV] = "http://localhost:3000/";
		expect(parseConnection("uc_2")).toEqual({ apiKey: "uc_2", chatbot: "env-bot", baseUrl: "http://localhost:3000" });
	});

	it("says what is missing", () => {
		delete process.env[CHATBOT_ENV];
		expect(() => parseConnection(undefined)).toThrow("/login");
		expect(() => parseConnection("uc_3")).toThrow(CHATBOT_ENV);
	});
});

describe("docGroups", () => {
	it("turns retrieval off unless groups are named", () => {
		delete process.env[DOC_GROUPS_ENV];
		expect(docGroups()).toEqual([RETRIEVAL_OFF_GROUP]);
		process.env[DOC_GROUPS_ENV] = " Lectures, ,Syllabus ";
		expect(docGroups()).toEqual(["Lectures", "Syllabus"]);
	});
});
