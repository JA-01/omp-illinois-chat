import { afterEach, describe, expect, it } from "bun:test";
import { API_KEY, type FakeServer, fakeServer, textReply } from "../helpers";
import { catalogModel, fetchEnabledModelIds, providerModels, serverOutputCap } from "../../src/models";

let server: FakeServer | undefined;
afterEach(() => server?.stop());

const connection = (baseUrl: string) => ({ apiKey: API_KEY, chatbot: "test-bot", baseUrl });

describe("fetchEnabledModelIds", () => {
	it("reads the enabled models from the server's not-enabled error", async () => {
		server = fakeServer(() =>
			Response.json(
				{
					error: "The requested model 'claude-sonnet-4-20250514' is not available in this project. … These models are available to use: deepseek-r1:70b, gpt-oss:120b, Qwen/Qwen3.6-27B",
				},
				{ status: 400 },
			),
		);
		expect(await fetchEnabledModelIds(connection(server.url))).toEqual([
			"deepseek-r1:70b",
			"gpt-oss:120b",
			"Qwen/Qwen3.6-27B",
		]);
		expect(server.requests[0]!.body).toMatchObject({ model: "claude-sonnet-4-20250514", course_name: "test-bot" });
	});

	it("resolves undefined when the probe model happens to be enabled", async () => {
		server = fakeServer(() => textReply("Hello"));
		expect(await fetchEnabledModelIds(connection(server.url))).toBeUndefined();
	});

	it("explains a bad key or chatbot", async () => {
		server = fakeServer(() => Response.json({ error: "Course metadata not found" }, { status: 404 }));
		await expect(fetchEnabledModelIds(connection(server.url))).rejects.toThrow('no chatbot named "test-bot"');
	});
});

describe("providerModels", () => {
	it("offers the models an agent session fits in, with the server's output caps", () => {
		const models = providerModels(["qwen3:32b", "Qwen/Qwen3.6-27B", "gpt-5", "brand-new-model"]);
		expect(models.map(model => [model.id, model.contextWindow, model.maxTokens])).toEqual([
			["Qwen/Qwen3.6-27B", 262_144, 8192],
			["gpt-5", 400_000, 32_768],
			["brand-new-model", 131_072, 16_384],
		]);
	});

	it("knows which runner caps output", () => {
		expect(serverOutputCap(catalogModel("claude-sonnet-4-6"))).toBe(4096);
		expect(serverOutputCap(catalogModel("claude-sonnet-4-6-thinking"))).toBeUndefined();
	});
});
