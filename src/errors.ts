import * as AIError from "@oh-my-pi/pi-ai/error";
import type { Connection } from "./config";

/**
 * An Illinois Chat failure. `status` and `errorId` are what omp's error classifier
 * (`AIError.classify`) reads to decide between retrying, compacting and giving up.
 */
export class IllinoisChatError extends Error {
	readonly errorId: number | undefined;

	constructor(
		message: string,
		readonly status?: number,
		...flags: AIError.Flag[]
	) {
		super(message);
		this.name = "IllinoisChatError";
		this.errorId = flags.length > 0 ? AIError.create(...flags) : undefined;
	}
}

/** The server answers errors as `{ error }`, `{ error, message }`, or plain text (413, gateway pages). */
export function errorDetail(body: string): string {
	try {
		const parsed = JSON.parse(body) as { error?: unknown; message?: unknown };
		const detail = parsed.message ?? parsed.error;
		if (typeof detail === "string") return detail;
	} catch {}
	return body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

/** The tail of the 400 the server sends for a model the chatbot does not enable. */
export const MODELS_LISTED = /These models are available to use: (.*)$/s;

/**
 * Turns an HTTP error from the Chat API into a message that says what to do about it.
 * `promptTokens` is the request's estimated size: the server reports a prompt longer than
 * the model's window as a bare 500, so the estimate is the only way to recognize one.
 */
export function httpError(
	status: number,
	body: string,
	connection: Connection,
	model: { id: string; contextWindow: number },
	promptTokens: number,
): IllinoisChatError {
	const detail = errorDetail(body);
	const chatbot = `"${connection.chatbot}"`;
	switch (status) {
		case 400: {
			const enabled = MODELS_LISTED.exec(detail)?.[1];
			if (enabled === undefined) {
				return new IllinoisChatError(`Illinois Chat rejected the request (400): ${detail}`, status);
			}
			const dashboard = `${connection.baseUrl}/${encodeURIComponent(connection.chatbot)}/dashboard`;
			return new IllinoisChatError(
				`Model ${model.id} is not enabled on chatbot ${chatbot}, which enables: ${enabled}. Turn the model on at ${dashboard} or pick another one.`,
				status,
			);
		}
		case 403:
			if (/invalid api key/i.test(detail)) {
				return new IllinoisChatError(
					"Illinois Chat rejected the API key (403). Run /login again, or check ILLINOIS_CHAT_API_KEY.",
					status,
					AIError.Flag.AuthFailed,
				);
			}
			if (/frozen/i.test(detail)) {
				return new IllinoisChatError(`Chatbot ${chatbot} is frozen by an Illinois Chat administrator (403).`, status);
			}
			return new IllinoisChatError(
				`The API key cannot use chatbot ${chatbot} (403: ${detail}). The Chat API only answers for chatbots the key's owner can edit.`,
				status,
			);
		case 404:
			return new IllinoisChatError(
				`Illinois Chat has no chatbot named ${chatbot} (404). Use the name from the chatbot's URL.`,
				status,
			);
		case 413:
			return new IllinoisChatError(
				`Illinois Chat refused the request as too large (413: ${detail}).`,
				status,
				AIError.Flag.ContextOverflow,
			);
		case 500:
			if (promptTokens > model.contextWindow) {
				return new IllinoisChatError(
					`Illinois Chat failed (500). The prompt is about ${promptTokens} tokens, over ${model.id}'s ${model.contextWindow}-token context window.`,
					status,
					AIError.Flag.ContextOverflow,
				);
			}
			return new IllinoisChatError(`Illinois Chat failed with an internal error (500): ${detail}`, status);
		case 502:
		case 503:
		case 504:
			return new IllinoisChatError(`Illinois Chat's gateway failed (${status}): ${detail}`, status, AIError.Flag.Transient);
		default:
			return new IllinoisChatError(`Illinois Chat HTTP ${status}: ${detail || "no body"}`, status);
	}
}
