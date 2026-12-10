/**
 * Illinois Chat (https://chat.illinois.edu) as an omp model provider.
 *
 * The Chat API is not OpenAI-compatible: the key travels in the JSON body, every request
 * names a chatbot (`course_name`), and `stream: true` returns raw text with reasoning
 * wrapped in `<think>…</think>`. The server also rewrites both directions: it replaces
 * the caller's system message, wraps the last message, runs retrieval, and passes every
 * reply through a citation rewriter. request.ts, response.ts and stream.ts work around
 * what that breaks; README.md lists each server behavior.
 */
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { API_KEY_ENV, DEFAULT_BASE_URL, parseConnection } from "./config";
import { login } from "./login";
import { DEFAULT_MODEL_ID, fetchEnabledModelIds, providerModels } from "./models";
import { streamIllinoisChat } from "./stream";

export default function illinoisChat(pi: ExtensionAPI): void {
	pi.registerProvider("illinois-chat", {
		baseUrl: DEFAULT_BASE_URL,
		// With `oauth` present, a /login credential wins and this variable is the fallback.
		apiKey: API_KEY_ENV,
		api: "illinois-chat-api",
		streamSimple: streamIllinoisChat,
		oauth: login,
		models: providerModels([DEFAULT_MODEL_ID]),
		async fetchDynamicModels(credential) {
			if (!credential) return [];
			const ids = await fetchEnabledModelIds(parseConnection(credential));
			return ids ? providerModels(ids) : [];
		},
		// The API takes no reasoning control: reasoning models think at the server's fixed
		// depth. An empty effort ladder keeps them reasoning models (thinking still streams)
		// without offering levels that would do nothing.
		rules: { "thinking-efforts": [] },
	});
}
