/**
 * Markdown ends an HTML block at the first blank line, so SVG code with blank lines in it
 * is cut off and the rest shows up as code. These helpers find SVG code and close it up.
 */

interface Found { start: number; end: number; code: string }

/** Finds top-level <svg>…</svg> code, ignoring fenced code blocks and inline code. */
export function findSvg(md: string): Found[] {
	const out: Found[] = [];
	const re = /(^|\n)[ \t]*(?:> ?)*(`{3,}|~{3,})[^\n]*|`+|<svg(?=[\s>])|<!--/gi;
	let m: RegExpExecArray | null;
	while ((m = re.exec(md))) {
		if (m[2]) {
			const close = new RegExp(`\\n[ \\t]*(?:> ?)*${m[2][0]}{${m[2].length},}[ \\t]*(?=\\n|$)`, "g");
			close.lastIndex = re.lastIndex;
			if (!close.exec(md)) break;
			re.lastIndex = close.lastIndex;
		} else if (m[0][0] === "`") {
			// Inline code can't continue past a blank line.
			const rest = md.slice(re.lastIndex).split(/\n[ \t]*\n/)[0];
			const c = new RegExp("(^|[^`])" + m[0] + "(?!`)").exec(rest);
			if (c) re.lastIndex += c.index + c[0].length;
		} else if (m[0] === "<!--") {
			const e = md.indexOf("-->", re.lastIndex);
			if (e < 0) break;
			re.lastIndex = e + 3;
		} else {
			const tag = /<svg(?=[\s>])|<\/svg\s*>/gi;
			tag.lastIndex = m.index;
			let depth = 0, t: RegExpExecArray | null;
			while ((t = tag.exec(md))) {
				depth += t[0][1] === "/" ? -1 : 1;
				if (!depth) break;
			}
			if (!t) continue;
			out.push({ start: m.index, end: tag.lastIndex, code: md.slice(m.index, tag.lastIndex) });
			re.lastIndex = tag.lastIndex;
		}
	}
	return out;
}

/** Removes blank lines and puts the opening tag on one line, which Markdown needs to see it as HTML. */
export function tidySvg(code: string): string {
	return code
		.replace(/^<svg(?:"[^"]*"|'[^']*'|[^>"'])*>/i, (t) => t.replace(/\s*\n\s*/g, " "))
		.replace(/\r\n?/g, "\n")
		.replace(/\n(?:[ \t]*(?:\n|$))+/g, "\n");
}

/** Tidies every SVG in a note. SVG that stands alone also gets the blank line it needs before and after it. */
export function fixSvg(md: string): string {
	let out = "", pos = 0;
	for (const f of findSvg(md)) {
		let before = md.slice(pos, f.start);
		const all = out + before;
		const line = all.slice(all.lastIndexOf("\n") + 1);
		const after = /^[^\n]*/.exec(md.slice(f.end))![0];
		const alone = /^ {0,3}$/.test(line) && !after.trim();
		if (alone && /[^\n]\n {0,3}$/.test(all) && !/>[ \t]*\n {0,3}$/.test(all)) before = before.replace(/( {0,3})$/, "\n$1");
		out += before + tidySvg(f.code);
		pos = f.end;
		if (alone && /^[ \t]*\n[ \t]*[^\s<]/.test(md.slice(pos))) out += "\n";
	}
	return out + md.slice(pos);
}

/** The SVG in pasted text that would not display, tidied, or null if the paste should be left alone. */
export function fixPastedSvg(text: string): string | null {
	const t = text.replace(/\r\n?/g, "\n").trim().replace(/^<\?xml[^>]*>\s*/i, "").replace(/^<!DOCTYPE svg[^>]*>\s*/i, "").replace(/^(?:<!--[\s\S]*?-->\s*)+(?=<svg)/i, "");
	const f = findSvg(t);
	if (f.length !== 1 || f[0].start !== 0 || f[0].end !== t.length) return null;
	const fixed = tidySvg(t);
	return fixed === text ? null : fixed;
}

/** Whether a position is inside a fenced code block. */
export function inFence(textBefore: string): boolean {
	let fence = "";
	for (const l of textBefore.split("\n")) {
		const m = /^\s*(?:> ?)*(`{3,}|~{3,})(.*)$/.exec(l);
		if (!m) continue;
		if (!fence) fence = m[1];
		else if (m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = "";
	}
	return !!fence;
}
