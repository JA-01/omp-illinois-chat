import type { ProviderModelConfig } from "@oh-my-pi/pi-coding-agent";
import { CATALOG, type CatalogModel } from "./catalog";
import type { Connection } from "./config";
import { errorDetail, httpError, MODELS_LISTED } from "./errors";

const BY_ID = new Map(CATALOG.map(model => [model.id, model]));

/** The free NCSA-hosted model new chatbots enable; listed before discovery has run. */
export const DEFAULT_MODEL_ID = "Qwen/Qwen3.6-27B";

/** omp's system prompt and tool catalog take about 10k tokens; smaller windows cannot hold a session. */
const MIN_CONTEXT_WINDOW = 32_768;

/** Output budget shown for models whose server path sets no cap of its own. */
const UNCAPPED_MAX_TOKENS = 32_768;

/** Server ids are added upstream before this catalog learns them: assume a modest model. */
const UNKNOWN_MODEL: Omit<CatalogModel, "id" | "name"> = {
	contextWindow: 131_072,
	runner: "openai-compatible",
	reasoning: false,
};

export function catalogModel(id: string): CatalogModel {
	return BY_ID.get(id) ?? { id, name: id, ...UNKNOWN_MODEL };
}

/**
 * Output tokens the server lets the model write, thinking included, or undefined where
 * its code path sets no limit below the model's own. Values from the runners in
 * apps/frontend/src/app/utils/*.ts.
 */
export function serverOutputCap(model: CatalogModel): number | undefined {
	switch (model.runner) {
		case "vllm":
			return 8192; // vllm.ts: max_tokens
		case "openai-compatible":
			return 16_384; // openaiCompatible.ts: maxTokens
		case "bedrock":
		case "sambanova":
			return 4096; // bedrock.ts, sambanova.ts
		case "anthropic":
		case "ollama":
			// anthropic.ts and ollama.ts cap answers at 4096 but add a 16k thinking budget
			// (Anthropic) or stream reasoning models uncapped (Ollama).
			return model.reasoning ? undefined : 4096;
		case "openai":
		case "gemini":
			return undefined;
	}
}

const FREE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

function providerModel(model: CatalogModel): ProviderModelConfig {
	return {
		id: model.id,
		name: model.name,
		reasoning: model.reasoning,
		// The server keeps images only in the last message and describes them in text for
		// most runners, so omp's image inputs would mostly vanish.
		input: ["text"],
		cost: FREE,
		contextWindow: model.contextWindow,
		maxTokens: serverOutputCap(model) ?? UNCAPPED_MAX_TOKENS,
	};
}

/** The models omp offers: those large enough for an agent session, in the server's order. */
export function providerModels(ids: readonly string[]): ProviderModelConfig[] {
	return ids
		.map(catalogModel)
		.filter(model => model.contextWindow >= MIN_CONTEXT_WINDOW)
		.map(providerModel);
}

/** Supported by every deployment but retired in June 2026, so no chatbot enables it. */
const PROBE_MODEL = "claude-sonnet-4-20250514";

/**
 * Lists the models the chatbot enables. The API has no listing endpoint for key holders,
 * but a request for a model the chatbot does not enable fails, before any retrieval or
 * generation, with a 400 that names the enabled ones. The same request checks the key
 * (403) and the chatbot name (404). Resolves undefined in the unlikely case that the
 * chatbot enables the probe model.
 */
export async function fetchEnabledModelIds(
	connection: Connection,
	signal?: AbortSignal,
): Promise<string[] | undefined> {
	const response = await fetch(`${connection.baseUrl}/api/chat-api/chat`, {
		method: "POST",
		headers: { "Content-Type": "application/json", "Accept-Encoding": "identity" },
		body: JSON.stringify({
			model: PROBE_MODEL,
			messages: [{ role: "user", content: "." }],
			course_name: connection.chatbot,
			api_key: connection.apiKey,
			stream: true,
		}),
		signal,
	});
	if (response.ok) {
		await response.body?.cancel();
		return undefined;
	}
	const body = await response.text();
	if (response.status === 400) {
		const listed = MODELS_LISTED.exec(errorDetail(body))?.[1];
		if (listed !== undefined) {
			return listed
				.split(",")
				.map(id => id.trim())
				.filter(Boolean);
		}
		if (body.includes("No models are available")) return [];
	}
	throw httpError(response.status, body, connection, catalogModel(PROBE_MODEL), 0);
}
