import { describe, expect, it } from "bun:test";
import { FilterRepair, ReplyParser, unescapeFiltered } from "../../src/response";

function repairInChunks(text: string, size: number): string {
	const repair = new FilterRepair();
	let out = "";
	for (let i = 0; i < text.length; i += size) out += repair.push(text.slice(i, i + size));
	return out + repair.end();
}

function parse(text: string, size: number) {
	const parts = { thinking: "", text: "" };
	const parser = new ReplyParser((kind, delta) => {
		parts[kind] += delta;
	});
	for (let i = 0; i < text.length; i += size) parser.push(text.slice(i, i + size));
	parser.end("");
	return { ...parts, open: parser.thinking };
}

describe("unescapeFiltered", () => {
	it("undoes sanitize-html's escaping exactly once", () => {
		expect(unescapeFiltered("a &lt; b &amp;&amp; c &gt; d")).toBe("a < b && c > d");
		// The model wrote `&lt;`; sanitize-html escaped its `&`.
		expect(unescapeFiltered("&amp;lt;")).toBe("&lt;");
	});
});

describe("FilterRepair", () => {
	// Each `received` is what the server's rewriter emitted for `original`.
	const cases = [
		["link with a query", "1. [docs](https://x.y/?b=1&amp;c=2) and & more", "1. [docs](https://x.y/?b=1&c=2) and & more"],
		["no space after the period", "v2.[0] &lt;b&gt;x) &lt;b&gt;", "v2.[0] <b>x) &lt;b&gt;"],
		["citation tag", "see &lt;cite&gt;Book&lt;/cite&gt; & &lt;", "see <cite>Book</cite> & &lt;"],
		["text outside spans stays as sent", "a &amp; b 3.14 [x] &lt;", "a &amp; b 3.14 [x] &lt;"],
	] as const;

	for (const [name, received, expected] of cases) {
		it(`${name}, in any chunking`, () => {
			for (const size of [1, 2, 3, 7, 1000]) expect(repairInChunks(received, size)).toBe(expected);
		});
	}

	it("releases an unclosed span at the end of the reply", () => {
		expect(repairInChunks("1. [never closed &amp;", 4)).toBe("1. [never closed &");
	});

	it("holds back nothing once a chunk cannot start a span", () => {
		const repair = new FilterRepair();
		expect(repair.push("plain text")).toBe("plain text");
		expect(repair.push(" item 4")).toBe(" item ");
		expect(repair.push(" done")).toBe("4 done");
	});
});

describe("ReplyParser", () => {
	it("splits reasoning and answer across any chunk boundary", () => {
		const reply = "<think>Step one.</think>\n\nAnswer 1. [a] x &lt; y (final) is **7**";
		for (const size of [1, 2, 5, 9, 1000]) {
			expect(parse(reply, size)).toEqual({
				thinking: "Step one.",
				text: "Answer 1. [a] x < y (final) is **7**",
				open: false,
			});
		}
	});

	it("keeps a literal <think> inside the answer as text", () => {
		expect(parse("The tag <think> opens reasoning.", 4)).toEqual({
			thinking: "",
			text: "The tag <think> opens reasoning.",
			open: false,
		});
	});

	it("reports reasoning that never closed", () => {
		expect(parse("<think>cut off", 3).open).toBe(true);
	});
});
