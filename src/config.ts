/** Everything a request needs besides the conversation: who asks, which chatbot answers, on which host. */
export interface Connection {
	apiKey: string;
	/** The chatbot's name: the slug in its URL, which the API calls `course_name`. */
	chatbot: string;
	baseUrl: string;
}

export const DEFAULT_BASE_URL = "https://chat.illinois.edu";
export const API_KEY_ENV = "ILLINOIS_CHAT_API_KEY";
export const CHATBOT_ENV = "ILLINOIS_CHAT_CHATBOT";
export const BASE_URL_ENV = "ILLINOIS_CHAT_BASE_URL";
export const DOC_GROUPS_ENV = "ILLINOIS_CHAT_DOC_GROUPS";

/** Older domain of the same service; it redirects, and a redirected POST loses its body. */
const LEGACY_HOSTS: Record<string, true> = { "uiuc.chat": true, "www.uiuc.chat": true };

/**
 * omp hands the transport a single string per request. A `/login` credential is the
 * JSON of a {@link Connection} (see login.ts); ILLINOIS_CHAT_API_KEY is a bare key whose
 * chatbot and host come from the environment.
 */
export function parseConnection(credential: string | undefined): Connection {
	if (!credential) {
		throw new Error(`No Illinois Chat credentials: run /login and pick Illinois Chat, or set ${API_KEY_ENV}.`);
	}
	if (credential.startsWith("{")) {
		const { apiKey, chatbot, baseUrl } = JSON.parse(credential) as Partial<Connection>;
		if (!apiKey || !chatbot) throw new Error("The stored Illinois Chat login is incomplete: run /login again.");
		return { apiKey, chatbot, baseUrl: baseUrl ?? DEFAULT_BASE_URL };
	}
	const chatbot = process.env[CHATBOT_ENV]?.trim();
	if (!chatbot) {
		throw new Error(
			`${API_KEY_ENV} is set but ${CHATBOT_ENV} is not: set it to your chatbot's name (the slug in its URL), or run /login.`,
		);
	}
	return { apiKey: credential, ...parseChatbot(chatbot), ...hostFromEnv() };
}

function hostFromEnv(): { baseUrl: string } | undefined {
	const value = process.env[BASE_URL_ENV]?.trim();
	return value ? { baseUrl: normalizeBaseUrl(value) } : undefined;
}

export function normalizeBaseUrl(value: string): string {
	const url = new URL(value);
	return Object.hasOwn(LEGACY_HOSTS, url.hostname) ? DEFAULT_BASE_URL : url.origin;
}

/**
 * Accepts a chatbot name or any URL of the chatbot (`https://chat.illinois.edu/my-bot/chat`);
 * a URL also names the host, which lets self-hosted Illinois Chat deployments work.
 */
export function parseChatbot(input: string): { chatbot: string; baseUrl: string } {
	const value = input.trim();
	if (!/^https?:\/\//i.test(value)) {
		const chatbot = value.replace(/^\/+|\/+$/g, "");
		if (!chatbot || chatbot.includes("/")) throw new Error(`"${input}" is not a chatbot name or URL.`);
		return { chatbot, baseUrl: DEFAULT_BASE_URL };
	}
	const url = new URL(value);
	const chatbot = decodeURIComponent(url.pathname.split("/").find(Boolean) ?? "");
	if (!chatbot) throw new Error(`"${input}" has no chatbot name in its path.`);
	return { chatbot, baseUrl: normalizeBaseUrl(url.origin) };
}

/**
 * Document groups searched for RAG context, which the server pastes into the last
 * message. Retrieval runs on every request with the whole user side of the transcript
 * as its query, so for a coding agent it is off unless ILLINOIS_CHAT_DOC_GROUPS names
 * groups ("All Documents" searches every document of the chatbot).
 */
export function docGroups(): string[] {
	const groups = (process.env[DOC_GROUPS_ENV] ?? "")
		.split(",")
		.map(group => group.trim())
		.filter(Boolean);
	// The API has no switch for retrieval: a group no document belongs to finds nothing.
	return groups.length > 0 ? groups : [RETRIEVAL_OFF_GROUP];
}

export const RETRIEVAL_OFF_GROUP = "omp-illinois-chat: retrieval off";
