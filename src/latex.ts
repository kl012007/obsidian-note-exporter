import { ANSWER, ROWS } from "./napkin";
import { findSvg } from "./svg";

export interface LatexOptions {
	/** Use \section instead of \section*, so headings are numbered and appear in a table of contents. */
	numbered: boolean;
	/** Turn # into \chapter instead of \section, for books and theses. */
	chapters?: boolean;
	/** Leave this off to drop footnotes and the marks that point to them. */
	footnotes: boolean;
	/** Stores SVG code as a picture and returns its file name. */
	svg(code: string): string;
	/** Adds the answers to the lines of a code block with calculations, or returns null for other blocks. */
	answers(lang: string, lines: string[]): string[] | null;
	/** Returns the file name to use in \includegraphics, or null if the image can't be used. */
	image(target: string): string | null;
}

const SPECIAL: Record<string, string> = {
	"\\": "\\textbackslash{}", "{": "\\{", "}": "\\}", $: "\\$", "&": "\\&", "#": "\\#", _: "\\_", "%": "\\%", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}", "<": "\\textless{}", ">": "\\textgreater{}",
	"→": "$\\rightarrow$", "←": "$\\leftarrow$", "⇒": "$\\Rightarrow$", "≤": "$\\leq$", "≥": "$\\geq$", "≠": "$\\neq$", "≈": "$\\approx$", "×": "$\\times$", "∞": "$\\infty$", "√": "$\\surd$", "✓": "$\\checkmark$",
};
export const esc = (s: string) => s.replace(/[\\{}$&#_%~^<>→←⇒≤≥≠≈×∞√✓]/g, (c) => SPECIAL[c]);
const escUrl = (s: string) => s.replace(/[%#&{}\\]/g, (c) => "\\" + c);

/** Converts note source to the body of a LaTeX document. TikZ blocks and math are passed through unchanged. */
export function toLatex(md: string, opt: LatexOptions): { body: string; preamble: string[]; warnings: string[] } {
	const preamble = new Set<string>();
	const warnings = new Set<string>();
	const notes = new Map<string, string>();
	const PLAIN = ["amsmath", "amssymb", "tikz", "graphicx", "xcolor", "hyperref", "inputenc", "fontenc", "geometry"];

	// With no size given, the real width is filled in once the picture has been loaded.
	const picture = (f: string, px = 0) => `\\adjustbox{max width=\\linewidth}{\\includegraphics[${px ? `width=${Math.round(px * 0.75)}pt` : "scale=1"}]{${f}}}`;

	// Pushes an answer to the right-hand side, on a line of its own if it doesn't fit.
	const answer = (a: string) => {
		const t = esc(a.slice(1).replace(/[\u202f\u00a0]/g, " "));
		return `\\hfill\\penalty0\\hspace*{\\fill}\\mbox{${a[0] === "t" ? `\\textbf{${t}}` : a[0] === "e" ? `\\emph{${t}}` : t}}`;
	};
	/** Lines of a calculation, as typed and with their answers. */
	const rows = (lines: string[]): string => lines.join("\n").trim().split(/\n\s*\n/).map((group) => "\\noindent\n" + group.split("\n").map((l) => {
		const m = ANSWER.exec(l), text = esc((m ? l.slice(0, m.index) : l).replace(/^\s*#{1,6}\s+/, "").trim());
		return (/^\s*#{1,6}\s/.test(l) ? `\\textbf{${text}}` : text) + (m ? answer(m[1]) : "");
	}).join("\\newline\n")).join("\n\n");

	const inline = (src: string): string => {
		const keep: string[] = [];
		const hold = (t: string) => { keep.push(t); return `\u0001${keep.length - 1}\u0002`; };
		const image = (target: string, size?: string) => {
			if (!/\.(png|jpe?g|gif|webp|bmp|svg|avif|heic)([?#].*)?$/i.test(target)) { warnings.add(`Embedded note not included: ${target}`); return hold(`\\emph{${esc(target)}}`); }
			const f = opt.image(target);
			if (!f) { warnings.add(`Image not included: ${target}`); return hold(`\\emph{[Image: ${esc(target)}]}`); }
			return hold(picture(f, size && /^\d+/.test(size) ? parseInt(size) : 0));
		};
		let s = src;
		s = s.replace(new RegExp(ANSWER, "g"), (_, a) => hold(answer(a)));
		s = s.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, __, c) => hold(`\\texttt{${esc(c.trim())}}`));
		s = s.replace(/\\([\\`*_{}\[\]()#+\-.!$|~=<>&%^])/g, (_, c) => hold(esc(c)));
		s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, m) => hold(display(m)));
		s = s.replace(/\$([^\s$](?:[^$\n]*[^\s$])?)\$(?!\d)/g, (_, m) => hold(`$${m}$`));
		s = s.replace(/%%[\s\S]*?%%/g, "").replace(/<!--[\s\S]*?-->/g, "");
		s = s.replace(/!\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_, t, z) => image(t.trim(), z));
		s = s.replace(/!\[([^\]]*)\]\(\s*<?([^)\s>]+(?:%20[^)\s>]*)*)>?(?:\s+"[^"]*")?\s*\)/g, (_, a, t) => image(t, /\|?(\d+)(?:x\d+)?$/.exec(a)?.[1]));
		s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_, t, a) => a || t.replace(/^#/, "").replace(/#/g, " > "));
		s = s.replace(/\[\^([^\]]+)\]/g, (_, id) => (opt.footnotes && notes.has(id) ? hold(`\\footnote{${inline(notes.get(id)!)}}`) : ""));
		s = s.replace(/\^\[([^\]]+)\]/g, (_, t) => (opt.footnotes ? hold(`\\footnote{${inline(t)}}`) : ""));
		s = s.replace(/\[([^\]]+)\]\(\s*<?((?:[^()\s>]|\([^()\s]*\))+)>?(?:\s+"[^"]*")?\s*\)/g, (_, t, u) => (/^(https?|mailto):/i.test(u) ? hold(`\\href{${escUrl(u)}}{${inline(t)}}`) : t));
		s = s.replace(/<(https?:\/\/[^>\s]+)>/g, (_, u) => hold(`\\url{${escUrl(u)}}`));
		s = s.replace(/https?:\/\/[^\s<>)\]\u0001]+[^\s<>)\].,;:!?\u0001]/g, (u) => hold(`\\url{${escUrl(u)}}`));
		s = s.replace(/\u0006([^\u0007]+)\u0007/g, (_, f) => hold(picture(f)));
		s = s.replace(/<br\s*\/?>/gi, () => hold("\\newline "));
		const tags: Record<string, string> = { b: "\\textbf{", strong: "\\textbf{", i: "\\emph{", em: "\\emph{", u: "\\underline{", s: "\\sout{", del: "\\sout{", mark: "\\hl{", sub: "\\textsubscript{", sup: "\\textsuperscript{", code: "\\texttt{", kbd: "\\texttt{" };
		s = s.replace(/<(b|strong|i|em|u|s|del|mark|sub|sup|code|kbd)>([\s\S]*?)<\/\1>/gi, (_, t, c) => hold(tags[t.toLowerCase()] + inline(c) + "}"));
		s = s.replace(/<\/?[a-z][^>]*>/gi, "");
		s = esc(s);
		const wrap = (re: RegExp, cmd: string) => { s = s.replace(re, (_, c) => `${cmd}{${c}}`); };
		wrap(/\*\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*\*/g, "\\textbf{\\emph");
		s = s.replace(/\\textbf\{\\emph\{([\s\S]*?)\}/g, "\\textbf{\\emph{$1}}");
		wrap(/\*\*(\S(?:[\s\S]*?\S)?)\*\*/g, "\\textbf");
		wrap(/\*([^\s*](?:[^*]*[^\s*])?)\*/g, "\\emph");
		s = s.replace(/(^|[^\w\\])\\_\\_(\S(?:[\s\S]*?\S)?)\\_\\_(?!\w)/g, "$1\\textbf{$2}");
		s = s.replace(/(^|[^\w\\])\\_(\S(?:[\s\S]*?\S)?)\\_(?!\w)/g, "$1\\emph{$2}");
		s = s.replace(/\\textasciitilde\{\}\\textasciitilde\{\}(\S(?:[\s\S]*?\S)?)\\textasciitilde\{\}\\textasciitilde\{\}/g, "\\sout{$1}");
		s = s.replace(/==(\S(?:[\s\S]*?\S)?)==/g, "\\hl{$1}");
		// soul's \hl can't contain protected commands, so use a colour box there.
		s = s.replace(/\\hl\{([^{}]*[\u0001\\][^{}]*)\}/g, "\\colorbox{yellow}{$1}");
		for (let i = 0; i < 20 && /\u0001/.test(s); i++) s = s.replace(/\u0001(\d+)\u0002/g, (_, n) => keep[+n]);
		return s;
	};

	const display = (m: string): string => {
		const t = m.trim().replace(/\n\s*\n/g, "\n");
		// These environments are already display math and break inside \[ \].
		if (/^\\begin\{(equation|align|gather|multline|flalign|alignat|eqnarray)\*?\}[\s\S]*\\end\{\1\*?\}$/.test(t)) return `\n${t}\n`;
		return `\n\\[\n${t}\n\\]\n`;
	};

	const tikz = (src: string): string => {
		const m = /\\begin\{document\}([\s\S]*?)\\end\{document\}/.exec(src);
		const head = m ? src.slice(0, m.index) : "";
		for (const raw of head.split("\n")) {
			const l = raw.trim();
			const pk = /^\\usepackage(?:\[[^\]]*\])?\{([^}]+)\}/.exec(l);
			if (!l || l.startsWith("\\documentclass") || (pk && PLAIN.includes(pk[1].trim()))) continue;
			preamble.add(l);
		}
		const body = (m ? m[1] : src).replace(/\n\s*\n/g, "\n").trim();
		return `\\begin{center}\n\\begin{adjustbox}{max width=\\linewidth}\n${body}\n\\end{adjustbox}\n\\end{center}`;
	};

	const cells = (l: string): string[] => {
		const code: string[] = [];
		const t = l.trim().replace(/`[^`]*`|\$[^$]+\$|\[\[[^\]]*\]\]/g, (c) => { code.push(c.replace(/\\\|/g, "|")); return `\u0003${code.length - 1}\u0004`; }).replace(/^\|/, "").replace(/\|$/, "");
		return t.replace(/\\\|/g, "\u0005").split("|").map((c) => c.trim().replace(/\u0005/g, "|").replace(/\u0003(\d+)\u0004/g, (_, n) => code[+n]));
	};

	const blocks = (lines: string[]): string => {
		const out: string[] = [];
		let para: string[] = [];
		const flush = () => { if (para.length) out.push(para.map((l, i) => inline(l.replace(/\s+$/, "")) + (i < para.length - 1 && !/\$\$/.test(l) ? "\\newline" : "")).join("\n")); para = []; };
		for (let i = 0; i < lines.length; i++) {
			const l = lines[i];
			let m: RegExpExecArray | null;
			if (!l.trim()) { flush(); continue; }
			if ((m = /^\s*(`{3,}|~{3,})\s*([^\s`{]*)/.exec(l))) {
				flush();
				const fence = m[1], lang = m[2].toLowerCase(), code: string[] = [];
				const close = new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`);
				for (i++; i < lines.length && !close.test(lines[i]); i++) code.push(lines[i]);
				const sums = opt.answers(lang, code);
				if (lang === ROWS) out.push(rows(code));
				else if (sums) out.push(`\\par\\medskip\\noindent\\hrulefill\\par\n${rows(sums)}\n\n\\noindent\\hrulefill\\par\\medskip`);
				else if (lang === "svg" && /<svg[\s>]/i.test(code.join("\n"))) out.push(`\\begin{center}\n${picture(opt.svg(code.join("\n").trim()))}\n\\end{center}`);
				else if (lang === "tikz") out.push(tikz(code.join("\n")));
				else if (lang === "math" || lang === "latex" && /^\s*\\begin\{(align|equation|gather)/.test(code[0] || "")) out.push(display(code.join("\n")));
				else {
					if (/^(mermaid|dataview|dataviewjs|chart|plantuml|functionplot|desmos-graph|excalidraw)/.test(lang)) warnings.add(`${lang} blocks are kept as code, because LaTeX can't draw them.`);
					out.push(`\\begin{Verbatim}[breaklines=true,breakanywhere=true,frame=single,fontsize=\\small]\n${code.join("\n").replace(/\\end\{Verbatim\}/g, "\\end {Verbatim}")}\n\\end{Verbatim}`);
				}
				continue;
			}
			if (/^\s*\$\$/.test(l) && !/\$\$[\s\S]*\$\$/.test(l)) {
				flush();
				const math = [l.replace(/^\s*\$\$/, "")];
				let rest = "";
				for (i++; i < lines.length; i++) { const k = lines[i].indexOf("$$"); if (k >= 0) { math.push(lines[i].slice(0, k)); rest = lines[i].slice(k + 2); break; } math.push(lines[i]); }
				out.push(display(math.join("\n")).trim());
				if (rest.trim()) para.push(rest);
				continue;
			}
			if (/^\s*%%\s*$/.test(l)) { flush(); for (i++; i < lines.length && !/%%\s*$/.test(lines[i]); i++); continue; }
			if ((m = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l))) {
				flush();
				const cmd = [...(opt.chapters ? ["chapter"] : []), "section", "subsection", "subsubsection", "paragraph", "subparagraph", "subparagraph"][m[1].length - 1];
				out.push(`\\${cmd}${opt.numbered && m[1].length < 4 ? "" : "*"}{\\texorpdfstring{${inline(m[2])}}{${esc(m[2].replace(/[$*`\\{}=]/g, ""))}}}` + (m[1].length > 3 ? "\\mbox{}\\par" : ""));
				continue;
			}
			if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); out.push("\\par\\noindent\\hrulefill\\par"); continue; }
			if (/page-break|break-(after|before):\s*(page|always)/.test(l) && /^\s*</.test(l)) { flush(); out.push("\\newpage"); continue; }
			if (/^\s*<(style|script|iframe|canvas)\b/i.test(l)) {
				flush();
				const tag = /<(\w+)/.exec(l)![1].toLowerCase();
				for (; i < lines.length && !new RegExp(`</${tag}>`, "i").test(lines[i]); i++);
				continue;
			}
			if (/^\s{0,3}>/.test(l)) {
				flush();
				const q: string[] = [];
				for (; i < lines.length && /^\s{0,3}>/.test(lines[i]); i++) q.push(lines[i].replace(/^\s{0,3}> ?/, ""));
				i--;
				const c = /^\[!([^\]|]+)[^\]]*\][+-]?\s*(.*)$/.exec(q[0]);
				if (c) {
					const t = c[2] || c[1][0].toUpperCase() + c[1].slice(1).toLowerCase();
					out.push(`\\begin{notebox}{${inline(t)}}\n${blocks(q.slice(1))}\n\\end{notebox}`);
				} else out.push(`\\begin{quote}\n${blocks(q)}\n\\end{quote}`);
				continue;
			}
			if (l.includes("|") && i + 1 < lines.length && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes("-") && lines[i + 1].includes("|")) {
				flush();
				const head = cells(l), al = cells(lines[i + 1]);
				const rows: string[][] = [];
				for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) rows.push(cells(lines[i]));
				i--;
				const spec = head.map((_, k) => { const a = al[k] || ""; const d = a.startsWith(":") && a.endsWith(":") ? "\\centering" : a.endsWith(":") ? "\\raggedleft" : "\\raggedright"; return `>{${d}\\arraybackslash}X`; }).join("|");
				const row = (r: string[], b = false) => head.map((_, k) => (b ? `\\textbf{${inline(r[k] || "")}}` : inline(r[k] || ""))).join(" & ") + " \\\\ \\hline";
				out.push(`\\par\\medskip\\noindent\n\\begin{tabularx}{\\linewidth}{|${spec}|}\n\\hline\n${[row(head, true), ...rows.map((r) => row(r))].join("\n")}\n\\end{tabularx}\\par\\medskip`);
				continue;
			}
			if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) {
				flush();
				const item = /^(\s*)([-*+]|\d+[.)])(\s+)(.*)$/;
				const width = (s: string) => s.replace(/\t/g, "    ").length;
				const base = width(item.exec(l)![1]), ord = /^\s*\d/.test(l);
				const items: string[][] = [];
				let start = 1;
				for (; i < lines.length; i++) {
					const t = lines[i], im = item.exec(t);
					if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(t)) break;
					if (im && width(im[1]) <= base) {
						if (/^\d/.test(im[2]) !== ord) break;
						if (!items.length && ord) start = parseInt(im[2]);
						items.push([im[4]]);
					} else if (!t.trim()) {
						const nx = lines[i + 1];
						if (nx === undefined || !nx.trim() || (width(/^\s*/.exec(nx)![0]) <= base && !item.test(nx))) break;
						items[items.length - 1].push("");
					} else {
						const ind = width(/^\s*/.exec(t)![0]);
						if (ind <= base && /^(#{1,6}\s|>|```|\$\$)/.test(t.trim())) break;
						items[items.length - 1].push(t.replace(/\t/g, "    ").slice(Math.min(ind, base + (ord ? 3 : 2))));
					}
				}
				i--;
				const env = ord ? "enumerate" : "itemize";
				out.push(`\\begin{${env}}${ord && start !== 1 ? `[start=${start}]` : ""}\n` + items.map((it) => {
					const task = /^\[(.)\]\s+(.*)$/.exec(it[0]);
					const lab = task ? (task[1] === " " ? "[$\\square$]" : "[$\\boxtimes$]") : "";
					return `\\item${lab} {}${blocks([task ? task[2] : it[0], ...it.slice(1)])}`;
				}).join("\n") + `\n\\end{${env}}`);
				continue;
			}
			para.push(l);
		}
		flush();
		return out.join("\n\n");
	};

	// Swap SVG code for a marker, which becomes a picture.
	let text = "", at = 0;
	for (const f of findSvg(md)) { text += md.slice(at, f.start) + `\u0006${opt.svg(f.code)}\u0007`; at = f.end; }
	text += md.slice(at);
	const src: string[] = [];
	let code = false, note = "";
	for (const l of text.replace(/\r\n?/g, "\n").split("\n")) {
		// The indented lines after a footnote belong to it.
		if (note && /^(\t| {2,})\s*\S/.test(l)) { notes.set(note, `${notes.get(note)} ${l.trim()}`.trim()); continue; }
		if (l.trim()) note = "";
		if (/^\s*(```|~~~)/.test(l)) code = !code;
		const f = !code && /^\[\^([^\]]+)\]:\s*(.*)$/.exec(l);
		if (f) { note = f[1]; notes.set(note, f[2]); } else src.push(l.replace(/\s\^[\w-]+$/, (m) => (code || /\$/.test(l) ? m : "")));
	}
	const body = blocks(src);
	const cjk = /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af\u0600-\u06ff\u0590-\u05ff]|[\ud800-\udbff]/.test(md);
	if (cjk) warnings.add("This note has emoji or non-Latin script. Compile it with XeLaTeX or LuaLaTeX and a font that supports them.");
	return { body, preamble: Array.from(preamble), warnings: Array.from(warnings) };
}
