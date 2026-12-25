/**
 * Pandoc's template language (https://pandoc.org/MANUAL.html#templates), so that templates written
 * for Pandoc work on phones and tablets too, where Pandoc itself can't run.
 */

export type Value = string | number | boolean | null | undefined | Value[] | { [key: string]: Value };
export type Context = { [key: string]: Value };

interface Pipe { name: string; args: string[] }
interface Expr { path: string[]; pipes: Pipe[] }
type Node =
	| { t: "text"; text: string }
	| { t: "var"; expr: Expr; sep: string }
	| { t: "if"; branches: { expr: Expr; body: Node[] }[]; other: Node[] }
	| { t: "for"; expr: Expr; body: Node[]; sep: Node[] }
	| { t: "partial"; name: string; over: Expr | null; pipes: Pipe[]; sep: string };

export const isPandocTemplate = (t: string) => /\$\s*body\s*\$|\$\{\s*body\s*\}/.test(t);

const DIRECTIVE = /\$\$|\$--[^\n]*|\$\{([^{}]*)\}|\$([^$\n]*)\$/g;
const PARTIAL = /^(?:([\w][\w.-]*(?:\/[^:]*)?):)?([\w][\w./-]*)\(\)((?:\/(?:"(?:[^"\\]|\\.)*"|[^["])*)?)(?:\[([^\]]*)\])?$/;
const VARIABLE = /^([\p{L}\p{N}_][\p{L}\p{N}_-]*(?:\.[\p{L}\p{N}_-]+)*)((?:\/(?:"(?:[^"\\]|\\.)*"|[^["])*)?)(?:\[([^\]]*)\])?$/u;

function pipes(src: string): Pipe[] {
	return src.split("/").map((p) => p.trim()).filter(Boolean).map((p) => {
		const [name, ...args] = p.match(/"(?:[^"\\]|\\.)*"|\S+/g) || [""];
		return { name, args: args.map((a) => (a[0] === '"' ? a.slice(1, -1).replace(/\\(.)/g, "$1") : a)) };
	});
}

function expression(src: string): Expr {
	const m = VARIABLE.exec(src.trim());
	if (!m || m[3] !== undefined) throw new Error(`The Pandoc template has a condition or loop that can't be read: ${src}`);
	return { path: m[1].split("."), pipes: pipes(m[2]) };
}

function parse(src: string): Node[] {
	let at = 0;
	const re = new RegExp(DIRECTIVE.source, "g");
	/** Skips the rest of a line that has nothing else on it. */
	const skipLine = () => {
		const m = /[ \t]*\n/y;
		m.lastIndex = at;
		if (!m.test(src)) return false;
		at = m.lastIndex;
		return true;
	};
	/** Reads up to one of the given keywords and returns that keyword. */
	const block = (ends: string[], opener = ""): { nodes: Node[]; end: string } => {
		const nodes: Node[] = [];
		const text = (s: string) => { if (s) nodes.push({ t: "text", text: s }); };
		for (;;) {
			re.lastIndex = at;
			const m = re.exec(src);
			if (!m) {
				text(src.slice(at));
				at = src.length;
				if (ends.length) throw new Error(`The Pandoc template has ${opener} without $${ends[ends.length - 1]}$.`);
				return { nodes, end: "" };
			}
			text(src.slice(at, m.index));
			at = re.lastIndex;
			if (m[0] === "$$") { text("$"); continue; }
			if (m[0].startsWith("$--")) {
				if (m.index === 0 || src[m.index - 1] === "\n") skipLine();
				continue;
			}
			const d = (m[1] ?? m[2]).trim();
			const word = /^(?:elseif(?=\()|else$|endif$|sep$|endfor$)/.exec(d)?.[0];
			if (word) {
				if (!ends.includes(word)) throw new Error(`The Pandoc template has $${word}$ in the wrong place.`);
				if (word === "elseif") at = m.index;
				return { nodes, end: word };
			}
			const open = /^(if|for)\((.*)\)$/.exec(d);
			if (open && open[1] === "if") nodes.push(condition(expression(open[2]), `$${d}$`));
			else if (open) {
				const expr = expression(open[2]), own = skipLine();
				const body = block(["sep", "endfor"], `$${d}$`);
				if (own) skipLine();
				let sep: Node[] = [];
				if (body.end === "sep") {
					sep = block(["endfor"], `$${d}$`).nodes;
					if (own) skipLine();
				}
				nodes.push({ t: "for", expr, body: body.nodes, sep });
			} else if (d !== "^" && d !== "~") {
				const p = PARTIAL.exec(d), v = p ? null : VARIABLE.exec(d);
				if (p) nodes.push({ t: "partial", name: p[2], over: p[1] ? expression(p[1]) : null, pipes: pipes(p[3]), sep: p[4] || "" });
				else if (v) nodes.push({ t: "var", expr: { path: v[1].split("."), pipes: pipes(v[2]) }, sep: v[3] || "" });
				// Not a directive, so this is a stray dollar sign. Look for the next one after it.
				else { text("$"); at = m.index + 1; }
			}
		}
	};
	const condition = (first: Expr, opener: string): Node => {
		const branches: { expr: Expr; body: Node[] }[] = [];
		let expr = first, other: Node[] = [];
		const own = skipLine();
		for (;;) {
			const b = block(["elseif", "else", "endif"], opener);
			branches.push({ expr, body: b.nodes });
			if (b.end !== "elseif") {
				if (own) skipLine();
				if (b.end === "else") {
					other = block(["endif"], opener).nodes;
					if (own) skipLine();
				}
				return { t: "if", branches, other };
			}
			re.lastIndex = at;
			const m = re.exec(src)!;
			at = re.lastIndex;
			expr = expression((m[1] ?? m[2]).trim().replace(/^elseif\((.*)\)$/, "$1"));
			skipLine();
		}
	};
	return block([]).nodes;
}

const isMap = (v: Value): v is { [key: string]: Value } => typeof v === "object" && v !== null && !Array.isArray(v);
const truthy = (v: Value): boolean => (Array.isArray(v) ? v.some(truthy) : isMap(v) ? Object.keys(v).length > 0 : v !== undefined && v !== null && v !== false && v !== "");
const show = (v: Value, sep = ""): string => (Array.isArray(v) ? v.map((x) => show(x)).join(sep) : isMap(v) ? "true" : v === undefined || v === null ? "" : String(v));

function roman(n: number): string {
	let out = "";
	for (const [v, s] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]] as [number, string][])
		while (n >= v) { out += s; n -= v; }
	return out;
}

function applyPipe(v: Value, p: Pipe): Value {
	const text = (f: (s: string) => string): Value => (Array.isArray(v) ? v.map((x) => applyPipe(x, p)) : isMap(v) || typeof v === "boolean" || v === null || v === undefined ? v : f(String(v)));
	const list = Array.isArray(v) ? v : null;
	switch (p.name) {
		case "pairs": return list ? list.map((value, i) => ({ key: String(i + 1), value })) : isMap(v) ? Object.keys(v).sort().map((key) => ({ key, value: v[key] })) : v;
		case "first": return list ? list[0] : v;
		case "last": return list ? list[list.length - 1] : v;
		case "rest": return list ? list.slice(1) : v;
		case "allbutlast": return list ? list.slice(0, -1) : v;
		case "length": return String(list ? list.length : isMap(v) ? Object.keys(v).length : show(v).length);
		case "reverse": return list ? list.slice().reverse() : text((s) => Array.from(s).reverse().join(""));
		case "uppercase": return text((s) => s.toUpperCase());
		case "lowercase": return text((s) => s.toLowerCase());
		case "chomp": return text((s) => s.replace(/\s+$/, ""));
		case "alpha": return text((s) => (/^\d+$/.test(s) ? String.fromCharCode(97 + ((+s + 25) % 26)) : s));
		case "roman": return text((s) => (/^\d+$/.test(s) ? roman(+s) : s));
		case "left": case "right": case "center": return text((s) => {
			const gap = Math.max(0, (parseInt(p.args[0]) || 0) - s.length), l = p.name === "left" ? 0 : p.name === "right" ? gap : gap >> 1;
			return (p.args[1] || "") + " ".repeat(l) + s + " ".repeat(gap - l) + (p.args[2] || "");
		});
		default: return v;
	}
}

function lookup(ctx: Context, e: Expr): Value {
	let v: Value = ctx;
	for (const k of e.path) v = isMap(v) && Object.prototype.hasOwnProperty.call(v, k) ? v[k] : undefined;
	return e.pipes.reduce(applyPipe, v);
}

/** A copy of the context in which the loop variable stands for one item. */
function withItem(ctx: Context, path: string[], item: Value): Context {
	const [k, ...rest] = path, old = ctx[k];
	return { ...ctx, [k]: rest.length ? withItem(isMap(old) ? old : {}, rest, item) : item };
}

/** Fills in a Pandoc template. `partials` holds the text of the files that $name()$ includes. */
export function renderPandoc(template: string, context: Context, partials: Map<string, string> = new Map()): string {
	const parsed = new Map<string, Node[]>();
	const items = (v: Value): Value[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
	const run = (nodes: Node[], ctx: Context, depth: number): string => nodes.map((n): string => {
		if (n.t === "text") return n.text;
		if (n.t === "var") return show(lookup(ctx, n.expr), n.sep);
		if (n.t === "if") return run(n.branches.find((b) => truthy(lookup(ctx, b.expr)))?.body || n.other, ctx, depth);
		if (n.t === "for") return items(lookup(ctx, n.expr)).map((v) => run(n.body, { ...withItem(ctx, n.expr.path, v), it: v }, depth)).join(run(n.sep, ctx, depth));
		if (depth > 20) throw new Error(`The Pandoc template includes itself: ${n.name}`);
		let body = parsed.get(n.name);
		if (!body) parsed.set(n.name, (body = parse((partials.get(n.name) || "").replace(/\n+$/, ""))));
		const once = (c: Context) => show(n.pipes.reduce(applyPipe, run(body!, c, depth + 1) as Value));
		return n.over ? items(lookup(ctx, n.over)).map((it) => once({ ...ctx, it })).join(n.sep) : once(ctx);
	}).join("");
	return run(parse(template), context, 0);
}

/** Names of the partials that a template includes. */
export function partialNames(template: string): string[] {
	const out = new Set<string>();
	for (const m of template.replace(/\$--[^\n]*/g, "").matchAll(/\$\{([^{}]*)\}|\$([^$\n]*)\$/g)) {
		const p = PARTIAL.exec((m[1] ?? m[2]).trim());
		if (p) out.add(p[2]);
	}
	return Array.from(out);
}
