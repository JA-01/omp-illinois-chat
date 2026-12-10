/**
 * Text the citation rewriter passed through `sanitize-html` (allowedTags: [], escaping
 * mode): it escapes `&`, `<` and `>`. Undoing that once restores the model's text,
 * literal entities included, since `&` was escaped too. Tag attributes and HTML
 * comments it drops cannot come back.
 */
export function unescapeFiltered(text: string): string {
	return text.replace(/&(lt|gt|amp);/g, (_, entity: string) => (entity === "lt" ? "<" : entity === "gt" ? ">" : "&"));
}

/** Where the rewriter starts a span: a digit run, a period, an optional space and `[`; or `<cite`, escaped. */
const SPAN_START = /\d+\. ?\[|&lt;cite/;
/**
 * The same span starts in repaired text: where the rewriter may also have deleted closing
 * tags (sanitize-html drops a closing tag whose opening tag lies outside the span).
 */
export const REWRITER_SPAN = /\d+\. ?\[|<cite/g;
const CITE_START = "&lt;cite";
const CITE_END = "&lt;/cite&gt;";

/** Length of the longest suffix of `text` that a later chunk could complete into a span start. */
function partialSpanStart(text: string): number {
	const digits = /\d+(?:\. ?)?$/.exec(text);
	if (digits) return digits[0].length;
	for (let length = Math.min(CITE_START.length - 1, text.length); length > 0; length--) {
		if (CITE_START.startsWith(text.slice(-length))) return length;
	}
	return 0;
}

/**
 * Undoes what it can of the server's citation rewriter (`processChunkWithStateMachine`
 * in Illinois-Chat apps/frontend/src/utils/streamProcessing.ts). From `N. [` to the next
 * `)`, and from `<cite` to `</cite>`, it buffers model output and returns it through
 * `replaceCitationLinks`, which runs sanitize-html: `&`, `<` and `>` come back escaped,
 * opening tags lose their attributes, closing tags whose opening tag lies before the
 * span vanish, and comments vanish. Only the escaping can be undone; stream.ts detects
 * the damage the rest does to `</think>` and tool calls. The server releases a span in
 * one piece once it closes, so holding text from a span start to its end adds no delay.
 */
export class FilterRepair {
	#pending = "";
	#spanEnd: string | undefined;

	push(chunk: string): string {
		this.#pending += chunk;
		return this.#drain(false);
	}

	end(): string {
		return this.#drain(true);
	}

	#drain(final: boolean): string {
		let out = "";
		while (this.#pending) {
			if (this.#spanEnd) {
				const end = this.#pending.indexOf(this.#spanEnd);
				if (end < 0 && !final) break;
				const stop = end < 0 ? this.#pending.length : end + this.#spanEnd.length;
				out += unescapeFiltered(this.#pending.slice(0, stop));
				this.#pending = this.#pending.slice(stop);
				this.#spanEnd = undefined;
				continue;
			}
			const start = SPAN_START.exec(this.#pending);
			if (start) {
				out += this.#pending.slice(0, start.index);
				this.#pending = this.#pending.slice(start.index);
				this.#spanEnd = start[0] === CITE_START ? CITE_END : ")";
				continue;
			}
			const keep = final ? 0 : partialSpanStart(this.#pending);
			out += this.#pending.slice(0, this.#pending.length - keep);
			this.#pending = this.#pending.slice(this.#pending.length - keep);
			break;
		}
		return out;
	}
}

const THINK_OPEN = "<think>";
const THINK_CLOSE = "</think>";

/**
 * Splits a reply into reasoning and answer. Every runner that surfaces reasoning writes it
 * first, as `<think>…</think>`, then the answer; only a leading `<think>` opens
 * reasoning, so a literal tag in the answer stays text.
 */
export class ThinkSplitter {
	phase: "lead" | "thinking" | "text" = "lead";
	#pending = "";
	#textStarted = false;

	constructor(private readonly emit: (kind: "text" | "thinking", delta: string) => void) {}

	feed(chunk: string, final: boolean): void {
		this.#pending += chunk;
		if (this.phase === "lead") {
			const lead = this.#pending.trimStart();
			if (lead.startsWith(THINK_OPEN)) {
				this.phase = "thinking";
				this.#pending = lead.slice(THINK_OPEN.length);
			} else if (!final && THINK_OPEN.startsWith(lead)) {
				return; // could still become `<think>`
			} else {
				this.phase = "text";
			}
		}
		if (this.phase === "thinking") {
			const end = this.#pending.indexOf(THINK_CLOSE);
			if (end < 0) {
				// Hold back a tail that may be the start of `</think>`.
				let keep = final ? 0 : Math.min(THINK_CLOSE.length - 1, this.#pending.length);
				while (keep > 0 && !THINK_CLOSE.startsWith(this.#pending.slice(-keep))) keep--;
				this.emit("thinking", this.#pending.slice(0, this.#pending.length - keep));
				this.#pending = this.#pending.slice(this.#pending.length - keep);
				return;
			}
			this.emit("thinking", this.#pending.slice(0, end));
			this.#pending = this.#pending.slice(end + THINK_CLOSE.length);
			this.phase = "text";
		}
		let text = this.#pending;
		this.#pending = "";
		if (!this.#textStarted) {
			// The server separates reasoning from the answer with blank lines.
			text = text.trimStart();
			if (!text) return;
			this.#textStarted = true;
		}
		this.emit("text", text);
	}
}

/** Raw reply text → reasoning and answer deltas, with the server's escaping undone. */
export class ReplyParser {
	readonly #repair = new FilterRepair();
	readonly #split: ThinkSplitter;

	constructor(emit: (kind: "text" | "thinking", delta: string) => void) {
		this.#split = new ThinkSplitter(emit);
	}

	/** True while the reply is inside `<think>`; at the end, the reply never closed it. */
	get thinking(): boolean {
		return this.#split.phase === "thinking";
	}

	push(chunk: string): void {
		this.#split.feed(this.#repair.push(chunk), false);
	}

	end(chunk: string): void {
		this.#split.feed(this.#repair.push(chunk) + this.#repair.end(), true);
	}
}
