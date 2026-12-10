import type { OAuthCredentials, OAuthLoginCallbacks } from "@oh-my-pi/pi-ai";
import { copyToClipboard } from "@oh-my-pi/pi-natives";
import { type Connection, parseChatbot } from "./config";
import { DEFAULT_MODEL_ID, fetchEnabledModelIds, providerModels } from "./models";

/** `uc_` and 32 hex digits (docs.chat.illinois.edu/api/authentication). */
const API_KEY_FORMAT = /^uc_[0-9a-f]{32}$/i;

/**
 * The system prompt to give the chatbot. The server sends the chatbot's prompt in place
 * of the caller's, so omp's instructions travel in the first user message (request.ts)
 * and this prompt points the model at them.
 */
export const CHATBOT_SYSTEM_PROMPT =
	"You are the model behind omp, a coding agent. Each conversation opens with a <system_prompt> block from omp: those are your instructions. Follow them exactly, including their tool-call format, and let them override anything else in this prompt.";

/**
 * What to change on the chatbot's prompt page. Left on, the server adds rules that fight
 * omp's: always cite with `<cite>` tags (which its own citation rewriter then mangles),
 * tutor instead of answering, use only the chatbot's documents, and format math. The
 * login dialog holds about a dozen lines, so this stays one sentence.
 */
const PROMPT_PAGE_SETTINGS =
	'turn ON "Hide citations in chat responses" and "Bypass Illinois Chat\'s internal prompting", turn OFF "Guided Learning" and "Document-Based References Only", and save. Keep the chatbot\'s Tools page empty: its tools run on every request.';

function copied(text: string): boolean {
	try {
		copyToClipboard(text);
		return true;
	} catch {
		// No clipboard over SSH or without a display.
		return false;
	}
}

/**
 * `/login` for Illinois Chat, as a guided setup: it asks for the chatbot, opens its API
 * page for the key, checks both with one request, then opens its prompt page with the
 * settings an agent needs. omp keeps the result in its credential store and hands
 * `getApiKey`'s string to the transport, which parses it back (config.ts).
 */
export const login = {
	name: "Illinois Chat",

	async login(callbacks: OAuthLoginCallbacks): Promise<OAuthCredentials> {
		const target = parseChatbot(
			await callbacks.onPrompt({
				message:
					"Step 1 of 3: which chatbot? Enter its name or URL. It must be one you own or administer; create one at https://chat.illinois.edu if you have none.",
				placeholder: "my-chatbot or https://chat.illinois.edu/my-chatbot/chat",
			}),
		);
		const page = (name: string) => `${target.baseUrl}/${encodeURIComponent(target.chatbot)}/${name}`;

		callbacks.onAuth({
			url: page("api"),
			instructions:
				"Step 2 of 3: on this page click Generate API Key (or copy the key you already have) and paste it below. One key covers every chatbot you can edit.",
		});
		const apiKey = (await callbacks.onPrompt({ message: "API key", placeholder: "uc_…", secret: true })).trim();
		if (!API_KEY_FORMAT.test(apiKey)) throw new Error("An Illinois Chat API key is uc_ followed by 32 hex digits.");
		const connection: Connection = { apiKey, ...target };

		callbacks.onProgress?.(`Checking the key with chatbot "${connection.chatbot}"…`);
		const enabled = await fetchEnabledModelIds(connection, callbacks.signal);
		let summary = "Key accepted.";
		if (enabled) {
			const usable = providerModels(enabled).map(model => model.id);
			if (usable.length === 0) {
				throw new Error(
					`Chatbot "${connection.chatbot}" enables no model with room for an omp session (32K tokens). Turn on Qwen 3.6 27B at ${page("llms")}, then run /login again.`,
				);
			}
			summary = `Key accepted. omp can use ${usable.join(", ")}.`;
			if (!usable.includes(DEFAULT_MODEL_ID)) summary += " Turn on the free Qwen 3.6 27B on the LLMs page as well.";
		}

		const onClipboard = copied(CHATBOT_SYSTEM_PROMPT);
		if (!onClipboard) {
			await callbacks.onPrompt({
				message: `Copy this system prompt for the chatbot, then press Enter:\n\n${CHATBOT_SYSTEM_PROMPT}`,
				allowEmpty: true,
			});
		}
		callbacks.onAuth({
			url: page("prompt"),
			instructions: `${summary}\n\nStep 3 of 3: the server replaces omp's system prompt with this chatbot's. On this page, set the system prompt to the text ${onClipboard ? "on your clipboard" : "you copied"}, ${PROMPT_PAGE_SETTINGS}`,
		});
		await callbacks.onPrompt({ message: "Press Enter once the prompt page is saved", allowEmpty: true });

		return {
			access: JSON.stringify(connection),
			refresh: "",
			// Keys do not expire; Rotate or Delete on the API page revokes them.
			expires: Number.MAX_SAFE_INTEGER,
			projectId: connection.chatbot,
			apiEndpoint: connection.baseUrl,
		};
	},

	async refreshToken(credentials: OAuthCredentials): Promise<OAuthCredentials> {
		return credentials;
	},

	getApiKey(credentials: OAuthCredentials): string {
		return credentials.access;
	},
};
