import type { Api, Model } from "@oh-my-pi/pi-ai";
import { countTokens, Encoding } from "@oh-my-pi/pi-natives";

type ModelTokenizer = NonNullable<Model<Api>["tokenizer"]>;

/**
 * omp's catalog names each model line's tokenizer (`model.tokenizer`); these are the
 * native counters behind those names, as omp's agent core maps them. The host does not
 * expose that map to extensions.
 */
const ENCODINGS: Record<ModelTokenizer, Encoding> = {
	"claude-v3": Encoding.ClaudeV3,
	"claude-v47": Encoding.ClaudeV47,
	"claude-v5": Encoding.ClaudeV5,
	"claude-v5-sonnet": Encoding.ClaudeV5Sonnet,
	qwen3: Encoding.Qwen3,
	"deepseek-v3": Encoding.DeepSeekV3,
	"kimi-k2": Encoding.KimiK2,
	glm5: Encoding.Glm5,
	qwen2: Encoding.Qwen2,
	minimax: Encoding.MiniMax,
	llama4: Encoding.Llama4,
	gemma3: Encoding.Gemma3,
	gemma4: Encoding.Gemma4,
	gemini4: Encoding.Gemini4,
	cl100k: Encoding.Cl100kBase,
	o200k: Encoding.O200kBase,
};

/**
 * Tokenizers omp rebuilt from billed counts rather than a published vocabulary: close,
 * not exact (see omp's token-counting-for-foreign-models.md).
 */
const MEASURED: Partial<Record<Encoding, true>> = {
	[Encoding.ClaudeV3]: true,
	[Encoding.ClaudeV47]: true,
	[Encoding.ClaudeV5]: true,
	[Encoding.ClaudeV5Sonnet]: true,
	[Encoding.Gemini4]: true,
};

/** Counts text in the model's own tokens, or in o200k (as omp does) when its tokenizer is unknown. */
export class TokenCounter {
	readonly #encoding: Encoding;
	/** False when the model's tokenizer is unknown and counts are only an estimate. */
	readonly known: boolean;
	/** True when counts match the model's tokenizer exactly. */
	readonly exact: boolean;

	constructor(model: Model<Api>) {
		this.known = model.tokenizer !== undefined;
		this.#encoding = model.tokenizer ? ENCODINGS[model.tokenizer] : Encoding.O200kBase;
		this.exact = this.known && !MEASURED[this.#encoding];
	}

	count(text: string): number {
		return text ? countTokens(text, this.#encoding) : 0;
	}
}

/**
 * Tokens a re-count of the received text may fall short of what the model generated:
 * the server trims the blank line after `</think>` and can swallow a trailing digit run.
 * A measured tokenizer may also be a few percent off.
 */
function capSlack(cap: number, counter: TokenCounter): number {
	return counter.exact ? 32 : Math.ceil(cap * 0.05);
}

/**
 * True when a reply spent the server's whole output budget. The server drops the
 * provider's finish reason and usage, so the only sign of a cut reply is its size: the
 * reasoning, the `</think>` that ended it, and the answer, counted in the model's tokens.
 * A re-count of a capped Qwen 3.6 reply came to 8191 of its 8192 tokens.
 */
export function reachedOutputCap(cap: number, counter: TokenCounter, thinking: string, text: string): boolean {
	if (!counter.known) return false;
	const limit = cap - capSlack(cap, counter);
	// Every token is at least one byte: shorter replies need no count.
	if (Buffer.byteLength(thinking) + Buffer.byteLength(text) < limit) return false;
	const tokens = counter.count(text) + (thinking ? counter.count(thinking) + 1 : 0);
	return tokens >= limit;
}
