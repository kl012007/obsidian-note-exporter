import type { App } from "obsidian";

/** What the Napkin Math plugin works out for a line. No text means that the line isn't math. */
interface Answer { text?: string; error?: boolean; isTotal?: boolean }
interface NapkinMath {
	evaluate(lines: string[], markdown: boolean): Answer[];
	findSheets(lines: string[]): { from: number; to: number; results: Answer[] }[];
}

/** An answer inside note text, until the text becomes LaTeX. */
export const ANSWER = /[ \t]*\u000e([^\u000f]*)\u000f/;
/** The language given to lines that are shown as typed, with their answers. */
export const ROWS = "\u000erows";

function napkinMath(app: App): NapkinMath | null {
	const p = (app as unknown as { plugins?: { plugins?: Record<string, Partial<NapkinMath>> } }).plugins?.plugins?.["napkin-math"];
	return p && typeof p.evaluate === "function" && typeof p.findSheets === "function" ? (p as NapkinMath) : null;
}

// The first letter says how the answer looks.
const mark = (line: string, a: Answer | undefined) => (a?.text ? `${line} \u000e${a.error ? "e" : a.isTotal ? "t" : "a"}${a.text}\u000f` : line);

/** Adds the answers to the lines of a calc block, or returns null if Napkin Math is off. */
export function answerBlock(app: App, lang: string, lines: string[]): string[] | null {
	const plugin = /^(calc|napkin)$/.test(lang) ? napkinMath(app) : null;
	if (!plugin) return null;
	const results = plugin.evaluate(lines, false);
	return lines.map((l, i) => mark(l, results[i]));
}

/** Adds the answers to a note that is a calculation sheet as a whole. Lines are only ever changed or fenced in, from line `from` up to `to`. */
export function answerSheet(app: App, md: string, from = 0, to = Infinity): string {
	const lines = md.split("\n"), part = () => lines.slice(from, to).join("\n");
	const close = lines[0]?.trimEnd() === "---" ? lines.findIndex((l, i) => i > 0 && l.trimEnd() === "---") : -1;
	if (close < 0 || !lines.slice(1, close).some((l) => /^calc:\s*(["']?)(true|yes|on)\1\s*$/i.test(l))) return part();
	// The note itself comes after the calc blocks in it.
	const sheet = napkinMath(app)?.findSheets(lines).slice(-1)[0];
	if (!sheet) return part();
	const out = lines.slice(from, Math.min(to, close + 1));
	const answer = (i: number) => sheet.results[i - sheet.from];
	let fence = "", list = false, callout = false;
	for (let i = Math.max(from, close + 1); i < Math.min(to, lines.length); i++) {
		const l = lines[i], f = /^\s*(?:> ?)*(`{3,}|~{3,})(.*)$/.exec(l);
		if (f) {
			if (!fence) fence = f[1];
			else if (f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = "";
		}
		if (f || fence || !l.trim()) { out.push(l); if (!l.trim()) list = list && /^\s/.test(lines[i + 1] || ""); continue; }
		if (/^\s*([-*+]|\d+[.)])\s/.test(l)) list = true;
		if (!/^\s{0,3}>/.test(l)) callout = false;
		else if (/^\s{0,3}> *\[!/.test(l)) callout = true;
		// Napkin Math shows no answers in callouts and tables. Lists and quotes stay what they are. Other lines are shown as typed, because * and $ are not formatting in a sheet.
		if (list || /^\s{0,3}(>|#{1,6}\s|\||<)/.test(l)) { out.push(callout || /^\s{0,3}(#|\||<)/.test(l) ? l : mark(l, answer(i))); continue; }
		let end = i;
		while (end < Math.min(to, lines.length) && lines[end].trim() && !/^\s*(?:([-*+]|\d+[.)])\s|>|#{1,6}\s|\||<|`{3}|~{3})/.test(lines[end])) end++;
		const run = lines.slice(i, end), plain = run.some((r) => r.includes("![[")) || !run.some((_, k) => answer(i + k)?.text);
		const rows = run.map((r, k) => mark(r, answer(i + k)));
		out.push(...(plain ? rows : ["~~~~~~" + ROWS, ...rows, "~~~~~~"]));
		i = end - 1;
	}
	return out.join("\n");
}
