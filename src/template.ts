import { esc } from "./latex";
import { plain } from "./note";
import { fillSample, isSample } from "./sample";
import { Context, Value, isPandocTemplate, renderPandoc } from "./pandoc";

/** Built-in template. {{packages}} is replaced by whatever the note needs. */
export const DEFAULT_TEMPLATE = `\\documentclass[11pt]{article}
\\usepackage{iftex}
\\ifPDFTeX
\\usepackage[utf8]{inputenc}
\\usepackage[T1]{fontenc}
\\usepackage{lmodern}
\\else
\\usepackage{fontspec}
\\fi
\\usepackage[{{paper}}paper,margin={{margin}}]{geometry}
{{packages}}
\\setlength{\\parindent}{0pt}
\\setlength{\\parskip}{6pt}
\\title{ {{title}} }
\\author{ {{author}} }
\\date{ {{date}} }
\\begin{document}
\\maketitle

{{content}}

\\end{document}
`;

export const STARTER_NOTE = `This note is a LaTeX template for Note Exporter. Only the code block below is used. Edit it as you like, or replace it with a template from your school or journal.

| Placeholder | Becomes |
|---|---|
| \`{{content}}\` | The note |
| \`{{title}}\` | The title chosen when you export |
| \`{{author}}\` | The author chosen when you export |
| \`{{date}}\` | The \`date\` property, or today |
| \`{{packages}}\` | The packages that the note needs |
| \`{{paper}}\`, \`{{margin}}\` | Page size and margin from the export settings |
| \`{{anything}}\` | The note property with that name, such as \`{{course}}\` |

Pandoc templates work too. A template with \`$body$\` in it is read as a Pandoc template.

\`\`\`latex
${DEFAULT_TEMPLATE}\`\`\`
`;

/** A template can be a .tex file, or a note with the LaTeX in a code block. */
export function templateSource(text: string, isNote: boolean): string {
	if (!isNote) return text;
	const m = /(?:^|\n)(`{3,}|~{3,})[ \t]*(?:latex|tex)\b[^\n]*\n([\s\S]*?)\n\1[ \t]*(?:\n|$)/i.exec(text);
	return m ? m[2] : text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
}

type Need = [RegExp, string, string?];
const NEEDS: Need[] = [
	[/\$|\\\[|\\begin\{(align|equation|gather)/, "amsmath"],
	[/\$|\\\[|\\begin\{(align|equation|gather)/, "amssymb"],
	[/\\includegraphics/, "graphicx"],
	[/\\begin\{adjustbox\}|\\adjustbox/, "adjustbox"],
	[/\\begin\{tabularx\}/, "tabularx"],
	[/\\colorbox|\\hl\{|\\textcolor|\\begin\{tikzpicture\}/, "xcolor"],
	[/\\hl\{/, "soul"],
	[/\\sout\{/, "ulem", "normalem"],
	[/\\begin\{Verbatim\}/, "fvextra"],
	[/\\begin\{enumerate\}\[start=/, "enumitem"],
	[/\\begin\{tikzpicture\}|\\tikz\b|\\usetikzlibrary/, "tikz"],
	[/\\begin\{notebox\}/, "tcolorbox"],
];

/** Signs that pdfLaTeX has no letter for. It would leave them out, so an amount would lose its currency. */
const SIGNS: Record<string, string> = {
	"₺": "TL\\,", "₹": "Rs\\,", "₽": "RUB\\,", "₴": "UAH\\,", "₪": "ILS\\,", "₿": "BTC\\,", "₸": "KZT\\,", "₼": "AZN\\,", "₾": "GEL\\,", "₲": "PYG\\,", "₵": "GHS\\,",
	"−": "\\ensuremath{-}", "π": "\\ensuremath{\\pi}", "Ω": "\\ensuremath{\\Omega}", "⅓": "\\ensuremath{\\frac13}", "⅔": "\\ensuremath{\\frac23}", "⅛": "\\ensuremath{\\frac18}", "★": "\\ensuremath{\\star}",
};

/** Loads only what the note uses, and never loads a package that the template or its class already has. */
export function packagesFor(body: string, extra: string[], template: string): string {
	const out = ["\\makeatletter"];
	const load = (name: string, opts = "") => out.push(`\\@ifpackageloaded{${name}}{}{\\usepackage${opts ? `[${opts}]` : ""}{${name}}}`);
	const all = body + "\n" + extra.join("\n");
	// AASTeX has a box with the name of an adjustbox command.
	if (/\{aastex/.test(template)) out.push("\\let\\splitbox\\relax");
	for (const [re, name, opts] of NEEDS) {
		if (!re.test(all)) continue;
		// These replace amssymb and clash with it.
		if (name === "amssymb" && /newtxmath|newpxmath|unicode-math|mathdesign|stix|\{(acmart|asmeconf|asmejour)\}/.test(template)) continue;
		load(name, opts);
	}
	const rest: string[] = [];
	for (const l of extra) {
		const m = /^\\usepackage(?:\[([^\]]*)\])?\{([^}]+)\}\s*(?:%.*)?$/.exec(l);
		if (m) m[2].split(",").forEach((n) => load(n.trim(), m[1]));
		else rest.push(l);
	}
	if (/\\begin\{notebox\}/.test(body)) out.push("\\@ifundefined{notebox}{\\tcbuselibrary{breakable}\\newtcolorbox{notebox}[1]{breakable,colback=blue!4!white,colframe=blue!40!black,title={#1}}}{}");
	const signs = Object.keys(SIGNS).filter((c) => all.includes(c));
	// A template can have its own way to write a sign, and other LaTeX programs take it from the font.
	if (signs.length) out.push(`\\ifx\\XeTeXversion\\undefined\\ifx\\directlua\\undefined`, ...signs.map((c) => `\\expandafter\\ifx\\csname u8:\\detokenize{${c}}\\endcsname\\relax\\DeclareUnicodeCharacter{${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}}{${SIGNS[c]}}\\fi`), "\\fi\\fi");
	if (/\\href|\\url|\\texorpdfstring/.test(all)) load("hyperref");
	out.push("\\makeatother", ...rest);
	if (/\\href|\\url|\\texorpdfstring/.test(all) && !/hyperref|hypersetup/.test(template)) out.push("\\hypersetup{hidelinks}");
	return out.join("\n");
}

export interface TemplateValues {
	content: string;
	/** Lines the note's own TikZ blocks want in the preamble. */
	extra: string[];
	paper: string;
	margin: string;
	title: string;
	authors: string[];
	properties: Record<string, unknown>;
	numbered: boolean;
	/** Text of the files that a Pandoc template includes. */
	partials: Map<string, string>;
	/** The abstract as LaTeX, for sample papers. */
	abstract: string;
	/** Converts Markdown in a property to LaTeX. */
	convert(md: string): string;
}

/** Babel's names for the languages in a note's lang property. */
const BABEL: Record<string, string> = {
	ar: "arabic", ca: "catalan", cs: "czech", da: "danish", de: "ngerman", "de-at": "naustrian", el: "greek", en: "english", "en-au": "australian", "en-gb": "british", "en-us": "american", es: "spanish",
	fi: "finnish", fr: "french", he: "hebrew", hu: "hungarian", id: "indonesian", it: "italian", nb: "norsk", nl: "dutch", nn: "nynorsk", no: "norsk", pl: "polish", pt: "portuguese", "pt-br": "brazilian",
	ro: "romanian", ru: "russian", sk: "slovak", sv: "swedish", tr: "turkish", uk: "ukrainian", vi: "vietnamese",
};

/** The variables that Pandoc would give its template. Note properties override the export settings. */
function pandocContext(v: TemplateValues): Context {
	const tex = (x: unknown): Value => {
		if (Array.isArray(x)) return x.map(tex);
		if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, tex(y)]));
		if (typeof x !== "string") return x as Value;
		// File names go into commands such as \includegraphics, which want them unescaped.
		return /^[^\s{}\\%#]+\.(pdf|png|jpe?g|eps|svg|bib|csl|tex|sty|cls|[ot]tf)$/i.test(x) ? x : esc(plain(x));
	};
	const raw = (x: unknown): Value => (Array.isArray(x) ? x.map(raw) : x === null || x === undefined ? undefined : String(x));
	const p = v.properties, named = p.author;
	const lang = typeof p.lang === "string" ? p.lang.toLowerCase().replace("_", "-") : "";
	const ctx: Context = {
		documentclass: "article", papersize: v.paper, geometry: `margin=${v.margin}`, numbersections: v.numbered, "toc-depth": "3",
		"babel-lang": BABEL[lang] || BABEL[lang.split("-")[0]],
		...(tex(p) as Context),
	};
	for (const k of ["header-includes", "include-before", "include-after"]) ctx[k] = raw(p[k]);
	if (typeof p.abstract === "string") ctx.abstract = v.convert(p.abstract);
	ctx.title = ctx["title-meta"] = esc(v.title);
	// Some templates want details for each author, such as $author.name$ and $author.affiliation$.
	const detailed = Array.isArray(named) && named.some((a) => a && typeof a === "object") && named.map((a) => plain(a).trim()).filter(Boolean).join() === v.authors.join();
	ctx.author = detailed ? tex(named) : v.authors.map(esc);
	ctx["author-meta"] = v.authors.map(esc).join("; ");
	ctx.date = esc(plain(p.date)) || "\\today";
	return ctx;
}

/** Fills in a template. `shell` is the result without the note, for finding the files that the template needs. */
export function fillTemplate(template: string, v: TemplateValues): { tex: string; shell: string; warnings: string[] } {
	if (!isPandocTemplate(template)) {
		if (!isSample(template)) return fillPlaceholders(template, v);
		const date = esc(plain(v.properties.date)) || "\\today";
		return fillSample(template.replace(/\r\n?/g, "\n"), { content: v.content, title: esc(v.title), authors: v.authors, abstract: v.abstract, date, properties: v.properties, esc }, (shell) => packagesFor(v.content + v.abstract, v.extra, shell));
	}
	const BODY = "\u0001body\u0002";
	let t = renderPandoc(template.replace(/\r\n?/g, "\n"), { ...pandocContext(v), body: BODY }, v.partials);
	const shell = t.split(BODY).join("");
	// As late as possible, so that the template can still load the same packages with its own options.
	const b = t.indexOf("\\begin{document}");
	const abstract = typeof v.properties.abstract === "string" ? v.convert(v.properties.abstract) : "";
	if (b >= 0) t = t.slice(0, b) + packagesFor(v.content + abstract, v.extra, shell) + "\n" + t.slice(b);
	return { tex: t.split(BODY).join(v.content), shell, warnings: [] };
}

function fillPlaceholders(template: string, v: TemplateValues): { tex: string; shell: string; warnings: string[] } {
	const warnings: string[] = [];
	const props = new Map(Object.keys(v.properties).map((k) => [k.toLowerCase(), v.properties[k]]));
	const prop = (k: string) => esc(plain(props.get(k)));
	const packages = packagesFor(v.content, v.extra, template);
	const known: Record<string, () => string> = {
		content: () => v.content, body: () => v.content, packages: () => packages, preamble: () => packages,
		title: () => esc(v.title), author: () => esc(v.authors.join(", ")), date: () => prop("date") || "\\today",
		paper: () => v.paper, margin: () => v.margin,
	};
	let t = template.replace(/\r\n?/g, "\n");
	const hasContent = /\{\{\s*(content|body)\s*\}\}/i.test(t);
	const end = t.lastIndexOf("\\end{document}");
	if (!hasContent) {
		if (end < 0) throw new Error("The LaTeX template needs {{content}} where the note should go.");
		t = t.slice(0, end) + "\n{{content}}\n\n" + t.slice(end);
		warnings.push("The template has no {{content}}, so the note was added at the end of the document.");
	}
	if (!/\{\{\s*(packages|preamble)\s*\}\}/i.test(t)) {
		const b = t.indexOf("\\begin{document}");
		if (b >= 0) t = t.slice(0, b) + "{{packages}}\n" + t.slice(b);
	}
	const missing = new Set<string>();
	// "\title{ {{title}} }" is easier to read than three braces in a row; the spaces are not wanted.
	t = t.replace(/\{ (\{\{[^{}\n]+\}\}) \}/g, "{$1}");
	const tex = t.replace(/\{\{\s*([\w][\w -]*?)\s*\}\}/g, (_, name: string) => {
		const k = name.toLowerCase();
		const has = Object.prototype.hasOwnProperty.call(known, k);
		if (!has && !props.has(k)) missing.add(name);
		return has ? known[k]() : prop(k);
	});
	if (missing.size) warnings.push(`The template asks for properties that this note doesn't have: ${Array.from(missing).join(", ")}. They were left empty.`);
	return { tex, shell: template, warnings };
}

/** Names of files that the template refers to, such as a class file or a logo. */
export function templateFiles(template: string): string[] {
	const out = new Set<string>();
	const src = template.replace(/(^|[^\\])%.*$/gm, "$1");
	const find = (re: RegExp, exts: string[]) => {
		let m: RegExpExecArray | null;
		while ((m = re.exec(src))) for (const n of m[1].split(",")) {
			const name = n.trim();
			if (!name || /[{}\\]/.test(name) || name.startsWith("/") || name.split("/").includes("..")) continue;
			for (const e of exts) if (!e || !name.toLowerCase().endsWith(e)) out.add(name + e);
		}
	};
	find(/\\(?:documentclass|LoadClass)(?:\[[^\]]*\])?\{([^}]+)\}/g, [".cls"]);
	find(/\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{([^}]+)\}/g, [".sty"]);
	find(/\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/g, ["", ".pdf", ".png", ".jpg", ".jpeg"]);
	find(/\\(?:input|include)\{([^}]+)\}/g, ["", ".tex"]);
	find(/\\(?:bibliography|addbibresource)(?:\[[^\]]*\])?\{([^}]+)\}/g, ["", ".bib"]);
	find(/\\bibliographystyle\{([^}]+)\}/g, [".bst"]);
	return Array.from(out);
}
