import { esc } from "./latex";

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
| \`{{title}}\` | The \`title\` property, or the file name |
| \`{{author}}\` | The \`author\` property, or the author in the settings |
| \`{{date}}\` | The \`date\` property, or today |
| \`{{packages}}\` | The packages that the note needs |
| \`{{paper}}\`, \`{{margin}}\` | Page size and margin from the export settings |
| \`{{anything}}\` | The note property with that name, such as \`{{course}}\` |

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

/** Loads only what the note uses, and never loads a package that the template or its class already has. */
export function packagesFor(body: string, extra: string[], template: string): string {
	const out = ["\\makeatletter"];
	const load = (name: string, opts = "") => out.push(`\\@ifpackageloaded{${name}}{}{\\usepackage${opts ? `[${opts}]` : ""}{${name}}}`);
	const all = body + "\n" + extra.join("\n");
	for (const [re, name, opts] of NEEDS) {
		if (!re.test(all)) continue;
		// These replace amssymb and clash with it.
		if (name === "amssymb" && /newtxmath|newpxmath|unicode-math|mathdesign|stix/.test(template)) continue;
		load(name, opts);
	}
	const rest: string[] = [];
	for (const l of extra) {
		const m = /^\\usepackage(?:\[([^\]]*)\])?\{([^}]+)\}\s*(?:%.*)?$/.exec(l);
		if (m) m[2].split(",").forEach((n) => load(n.trim(), m[1]));
		else rest.push(l);
	}
	if (/\\begin\{notebox\}/.test(body)) out.push("\\@ifundefined{notebox}{\\tcbuselibrary{breakable}\\newtcolorbox{notebox}[1]{breakable,colback=blue!4!white,colframe=blue!40!black,title={#1}}}{}");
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
	author: string;
	properties: Record<string, unknown>;
}

const plain = (v: unknown): string => {
	if (v === null || v === undefined) return "";
	if (Array.isArray(v)) return v.map(plain).filter(Boolean).join(", ");
	if (typeof v === "object") return "";
	return String(v).replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1");
};

export function fillTemplate(template: string, v: TemplateValues): { tex: string; warnings: string[] } {
	const warnings: string[] = [];
	const props = new Map(Object.keys(v.properties).map((k) => [k.toLowerCase(), v.properties[k]]));
	const prop = (k: string) => esc(plain(props.get(k)));
	const packages = packagesFor(v.content, v.extra, template);
	const known: Record<string, () => string> = {
		content: () => v.content, body: () => v.content, packages: () => packages, preamble: () => packages,
		title: () => prop("title") || esc(v.title), author: () => prop("author") || prop("authors") || esc(v.author), date: () => prop("date") || "\\today",
		paper: () => v.paper, margin: () => v.margin,
	};
	let t = template.replace(/\r\n?/g, "\n");
	// Pandoc templates use $body$. Without it, dollar signs are just math.
	if (/\$body\$/.test(t)) {
		if (/\$(if|for)\(/.test(t)) warnings.push("This template uses Pandoc conditions such as $if()$, which are not supported. Replace those lines by hand.");
		t = t.replace(/\$(body|title|author|date)\$/g, "{{$1}}");
	}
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
	return { tex, warnings };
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
