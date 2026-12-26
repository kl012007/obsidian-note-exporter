/**
 * Journals and conferences hand out a finished sample paper instead of a template with placeholders.
 * This puts a note in such a file: the title, authors, abstract and keywords are swapped, and the
 * sample text is replaced. Everything else, such as packages and settings, stays as it is.
 */
import { plain } from "./note";

export interface SampleValues {
	content: string;
	title: string;
	authors: string[];
	/** LaTeX, or "" if the note has none. */
	abstract: string;
	date: string;
	properties: Record<string, unknown>;
	esc(s: string): string;
}

/** Stands for the abstract while the sample text around it is removed. */
const MARK = "\u0003";

interface Author { name: string; dept: string; org: string; city: string; country: string; email: string }
interface Range { from: number; to: number }
interface Command extends Range { args: string[]; opt: string }
interface Edit extends Range { text: string }

/** Same length as the source, with comments and verbatim text blanked out. */
function maskOf(t: string): string {
	const blank = (s: string) => s.replace(/[^\n]/g, " ");
	return t
		.replace(/\\begin\{(verbatim\*?|Verbatim|lstlisting|comment|minted)\}[\s\S]*?\\end\{\1\}/g, blank)
		.replace(/\\verb\*?([^\sa-zA-Z*])[^\n]*?\1/g, blank)
		.replace(/(^|[^\\])((?:\\\\)*)%[^\n]*/gm, (m, a: string, b: string) => a + b + blank(m.slice(a.length + b.length)));
}

/** Position after the bracket that closes the one at `i`, or -1. */
function closing(mask: string, i: number): number {
	const open = mask[i], shut = open === "{" ? "}" : "]";
	let depth = 0;
	for (let k = i; k < mask.length; k++) {
		if (mask[k] === "\\") { k++; continue; }
		if (open === "[" && mask[k] === "{") { k = closing(mask, k) - 1; if (k < 0) return -1; continue; }
		if (mask[k] === open) depth++;
		else if (mask[k] === shut && !--depth) return k + 1;
	}
	return -1;
}

const DEFINES = /\\(?:(?:re)?newcommand|providecommand|let|[gx]?def|DeclareRobustCommand)\s*\*?\s*\{?\s*$/;

/** Uses of a command with up to `max` arguments, but not its definition. */
function commands(t: string, mask: string, names: string, max = 1, end = mask.length): Command[] {
	const out: Command[] = [];
	const re = new RegExp(`\\\\(?:${names})(?![a-zA-Z@])\\*?`, "g");
	for (let m = re.exec(mask); m && m.index < end; m = re.exec(mask)) {
		if (DEFINES.test(mask.slice(Math.max(0, m.index - 40), m.index))) continue;
		const c: Command = { from: m.index, to: re.lastIndex, args: [], opt: "" };
		for (;;) {
			const k = c.to + /^[ \t]*\n?[ \t]*/.exec(mask.slice(c.to, c.to + 200))![0].length;
			if (mask[k] !== "[" && (mask[k] !== "{" || c.args.length >= max)) break;
			const e = closing(mask, k);
			if (e < 0) break;
			if (mask[k] === "{") c.args.push(t.slice(k + 1, e - 1));
			else if (!c.args.length) c.opt = t.slice(k + 1, e - 1);
			c.to = e;
		}
		out.push(c);
		re.lastIndex = c.to;
	}
	return out;
}

/** Uses of an environment. */
function environments(mask: string, names: string, end: number): Range[] {
	const out: Range[] = [];
	const re = new RegExp(`\\\\begin\\{(${names})\\}`, "g");
	for (let m = re.exec(mask); m && m.index < end; m = re.exec(mask)) {
		const shut = `\\end{${m[1]}}`, e = mask.indexOf(shut, m.index);
		if (e >= 0) out.push({ from: m.index, to: (re.lastIndex = e + shut.length) });
	}
	return out;
}

const HEADING = /\\(part|chapter|section|subsection)\*?\s*[[{]/g;
const ABSTRACT = /^\s*(abstract|summary|özet|zusammenfassung|résumé|resumen)\s*$/i;
const KEYWORD_ENV = "IEEEkeywords|keywords?|Keywords?";
const KEYWORD_CMD = "keywords?|Keywords?";

interface Layout { mask: string; begin: number; start: number; end: number; abstractHeading: Range | null }

/** Finds where the sample text starts and ends. Null if the file isn't a sample paper. */
function layoutOf(t: string): Layout | null {
	const mask = maskOf(t), tag = "\\begin{document}";
	const b = mask.indexOf(tag), end = mask.lastIndexOf("\\end{document}");
	if (b < 0 || end < b || !/\\documentclass/.test(mask)) return null;
	const begin = b + tag.length;
	let abstractHeading: Range | null = null;
	const main = mask.indexOf("\\mainmatter", begin);
	if (main >= 0) return { mask, begin, start: main + "\\mainmatter".length, end, abstractHeading };
	HEADING.lastIndex = begin;
	for (let m = HEADING.exec(mask); m && m.index < end; m = HEADING.exec(mask)) {
		if (abstractHeading && !abstractHeading.to) abstractHeading.to = m.index;
		const e = closing(mask, HEADING.lastIndex - 1);
		if (!abstractHeading && e > 0 && ABSTRACT.test(mask.slice(HEADING.lastIndex, e - 1))) { abstractHeading = { from: m.index, to: 0 }; continue; }
		return { mask, begin, start: m.index, end, abstractHeading };
	}
	if (abstractHeading) return { mask, begin, start: end, end, abstractHeading: { from: abstractHeading.from, to: end } };
	// No headings, so the text starts after the title and whatever belongs to it.
	const front = [...commands(t, mask, `maketitle|tableofcontents|${KEYWORD_CMD}`, 1, end), ...environments(mask, `abstract|${KEYWORD_ENV}`, end), ...environments(mask, "frontmatter", end)].filter((c) => c.from >= begin);
	if (!/\\maketitle(?![a-zA-Z])|\\begin\{frontmatter\}/.test(mask.slice(begin, end))) return null;
	return { mask, begin, start: Math.max(...front.map((c) => c.to)), end, abstractHeading };
}

const PLACEHOLDER = /\{\{\s*(content|body|title|author|date|packages|preamble|paper|margin)\s*\}\}/i;
export const isSample = (t: string) => !PLACEHOLDER.test(t) && layoutOf(t) !== null;

/** How the sample writes its headings, so that the note does the same. */
export function sampleHeadings(t: string): { numbered: boolean | null; chapters: boolean } {
	const l = layoutOf(t);
	const body = l ? l.mask.slice(l.start, l.end) : "";
	return { numbered: /\\(section|chapter)\s*[[{]/.test(body) ? true : /\\(section|chapter)\*/.test(body) ? false : null, chapters: /\\chapter\*?\s*[[{]/.test(body) };
}

/** Files that the text of the sample is split into. The preamble can keep loading its own. */
export function sampleInputs(t: string): { from: number; to: number; name: string }[] {
	const mask = maskOf(t), b = mask.indexOf("\\begin{document}");
	return b < 0 ? [] : commands(t, mask, "input|include|subfile").filter((c) => c.from > b && c.args.length).map((c) => ({ from: c.from, to: c.to, name: c.args[0].trim() }));
}

const field = (o: Record<string, unknown>, ...keys: string[]) => {
	for (const k of Object.keys(o)) if (keys.includes(k.toLowerCase())) { const v = plain(o[k]).trim(); if (v) return v; }
	return "";
};

/** Names from the export, with details from the author property or from properties of the note. */
function authorsOf(v: SampleValues): Author[] {
	const listed = ([] as unknown[]).concat(v.properties.author ?? v.properties.authors ?? []);
	return v.authors.map((name) => {
		const own = listed.find((a) => a && typeof a === "object" && plain(a).trim() === name) as Record<string, unknown> | undefined;
		const o = own || v.properties;
		const place = field(o, "city", "address", "location"), country = field(o, "country");
		const cut = country ? -1 : place.lastIndexOf(",");
		return {
			name: v.esc(name), dept: v.esc(field(o, "department", "dept")), org: v.esc(field(o, "organization", "organisation", "affiliation", "institution", "institute", "university", "school")),
			city: v.esc(cut < 0 ? place : place.slice(0, cut).trim()), country: v.esc(country || (cut < 0 ? "" : place.slice(cut + 1).trim())), email: v.esc(field(o, "email", "mail")),
		};
	});
}

const join = (sep: string, ...x: string[]) => x.filter(Boolean).join(sep);
const place = (a: Author) => join(", ", a.city, a.country);

/** Writes the authors in the way that the sample does. */
function authorBlock(mask: string, authors: Author[], lni: boolean): string {
	const has = (name: string) => new RegExp(`\\\\${name}(?![a-zA-Z@])`).test(mask);
	const each = (f: (a: Author, n: number) => string, sep = "\n") => authors.map((a, i) => f(a, i + 1)).join(sep);
	const where = (a: Author) => join(", ", a.dept, a.org, place(a));
	if (!authors.length) return has("SetAuthors") ? "\\SetAuthors{}" : "\\author{}";
	if (has("IEEEauthorblockN")) return `\\author{${each((a) => `\\IEEEauthorblockN{${a.name}}\n\\IEEEauthorblockA{${join(" \\\\\n", a.dept && `\\textit{${a.dept}}`, a.org && `\\textit{${a.org}}`, place(a), a.email)}}`, "\n\\and\n")}}`;
	if (has("SetAuthors")) return `\\SetAuthors{${each((a, n) => a.name + (where(a) ? `\\affil{${n}}` : "") + (a.email ? `\\CorrespondingAuthor{${a.email}}` : ""), ", ")}}\n` + each((a, n) => (where(a) ? `\\SetAffiliation{${n}}{${where(a)}}` : ""));
	if (lni) return each((a, n) => `\\author[${n}]{${a.name}}{${a.email}}{}`) + "\n" + each((a, n) => `\\affil[${n}]{${join("\\\\", a.org, a.dept, a.city, a.country)}}`);
	if (has("institute")) {
		const many = authors.length > 1 && has("inst");
		const mail = (a: Author) => a.email && (has("email") || /\{(?:[^{}]*\/)?llncs\}/.test(mask) ? `\\email{${a.email}}` : a.email);
		return `\\author{${each((a, n) => a.name + (many ? `\\inst{${n}}` : ""), " \\and ")}}\n\\institute{${each((a) => join(" \\\\ ", where(a), mail(a)), " \\and ")}}`;
	}
	if (has("institution")) return each((a) => `\\author{${a.name}}\n${a.email ? `\\email{${a.email}}\n` : ""}\\affiliation{%\n  ${a.dept ? `\\department{${a.dept}}\n  ` : ""}\\institution{${a.org}}\n  \\city{${a.city}}\n  \\country{${a.country || "\\relax"}}}`);
	if (has("fnm")) return each((a, n) => {
		const cut = a.name.lastIndexOf(" ");
		return `\\author${n === 1 ? "*" : ""}[${n}]{${cut < 0 ? `\\sur{${a.name}}` : `\\fnm{${a.name.slice(0, cut)}} \\sur{${a.name.slice(cut + 1)}}`}}${a.email ? `\\email{${a.email}}` : ""}`;
	}) + "\n" + each((a, n) => `\\affil${n === 1 ? "*" : ""}[${n}]{${join(", ", a.dept && `\\orgdiv{${a.dept}}`, a.org && `\\orgname{${a.org}}`, place(a) && `\\orgaddress{${join(", ", a.city && `\\city{${a.city}}`, a.country && `\\country{${a.country}}`)}}`)}}`);
	if (has("affiliation") && /organization\s*=/.test(mask)) return each((a, n) => `\\author[${n}]{${a.name}}\n${a.email ? `\\ead{${a.email}}\n` : ""}\\affiliation[${n}]{organization={${join(", ", a.dept, a.org)}},\n            city={${a.city}},\n            country={${a.country}}}`);
	if (has("affiliation")) return each((a) => join("\n", `\\author{${a.name}}`, a.email && `\\email{${a.email}}`, where(a) && `\\affiliation{${where(a)}}`));
	if (has("affil")) return each((a, n) => `\\author[${n}]{${a.name}}`) + "\n" + each((a, n) => `\\affil[${n}]{${join(", ", where(a), a.email)}}`);
	if (has("address")) return each((a, n) => (has("ead") ? join("\n", `\\author[${n}]{${a.name}}`, a.email && `\\ead{${a.email}}`, `\\address[${n}]{${where(a)}}`) : join("\n", `\\author{${a.name}}`, where(a) && `\\address{${where(a)}}`, a.email && `\\email{${a.email}}`)));
	return `\\author{${each((a) => join(" \\\\\n", a.name, a.dept, a.org, place(a), a.email && `\\texttt{${a.email}}`), has("And") ? "\n\\And\n" : "\n\\and\n")}}`;
}

/** Details of the sample's authors, and how many arguments each command has. */
const AUTHOR_PARTS: [string, number][] = [
	["author|authornote|affiliation|affil|altaffiliation|additionalaffiliation|email|ead|orcid|authorrunning|titlerunning|institute|cortext|fntext|tnotetext|credit|shorttitle|shortauthors|equalcont|homepage|address|curraddr|subtitle|SetAuthors|thanks", 1],
	["authornotemark|cormark|fnmark|tnotemark|nocollaboration|noaffiliation", 0],
	["SetAffiliation|collaboration", 2],
];
const SAMPLE_ENV = "graphicalabstract|highlights|nomenclature|teaserfigure|strip|figure\\*?|table\\*?|CCSXML";
const OWN_DETAILS = "acmConference|acmJournal|acmDOI|acmISBN|conference|journal|ConfName|PaperNo|llncsdoi|confName|subjclass";

/** Puts the note in the sample. `packages` gets the document without the note and returns what the note still needs. */
export function fillSample(t: string, v: SampleValues, packages: (shell: string) => string): { tex: string; shell: string; warnings: string[] } {
	const l = layoutOf(t)!;
	const { mask, begin, start } = l;
	const warnings: string[] = [], edits: Edit[] = [];
	const inside = (c: Range) => edits.some((e) => c.from < e.to && c.to > e.from);
	const edit = (c: Range, text: string) => { if (!inside(c)) edits.push({ from: c.from, to: c.to, text }); };

	const titles = commands(t, mask, "title|Title", 1, start).filter((c) => c.args.length);
	const fund = plain(v.properties.funding).trim();
	titles.forEach((c, i) => edit(c, i ? "" : `\\title${/=/.test(c.opt) ? `[${c.opt}]` : ""}{${v.title}${fund ? `\\thanks{${v.esc(fund)}}` : ""}}`));
	if (!titles.length && v.title) warnings.push("The template has no \\title, so the title was left out.");

	const abstracts: Edit[] = [
		...environments(mask, "abstract", start).map((r) => ({ ...r, text: `\\begin{abstract}\n${MARK}\n\\end{abstract}` })),
		...commands(t, mask, "abstract", 1, start).filter((c) => c.args.length).map((c) => ({ from: c.from, to: c.to, text: `\\abstract{${MARK}}` })),
		...(l.abstractHeading ? [{ ...l.abstractHeading, text: `${/^\\\w+\*?/.exec(mask.slice(l.abstractHeading.from))![0]}{Abstract}\n${MARK}\n\n` }] : []),
	];
	const words = ([] as unknown[]).concat(v.properties.keywords ?? []).flatMap((k) => (typeof k === "string" ? k.split(/[,;]/) : [plain(k)])).map((k) => v.esc(k.trim())).filter(Boolean);
	const list = (sample: string) => words.join(/\\sep\b/.test(sample) ? " \\sep " : /\\and\b/.test(sample) ? " \\and " : /;/.test(sample) ? "; " : ", ");
	const keywords: Edit[] = [
		...environments(mask, KEYWORD_ENV, start).map((r) => { const n = /\{(\w+)\}/.exec(mask.slice(r.from))![1]; return { ...r, text: `\\begin{${n}}\n${list(t.slice(r.from, r.to))}\n\\end{${n}}` }; }),
		...commands(t, mask, KEYWORD_CMD, 1, start).filter((c) => c.args.length).map((c) => ({ from: c.from, to: c.to, text: `${/^\\\w+/.exec(mask.slice(c.from))![0]}{${list(c.args[0])}}` })),
	];
	abstracts.forEach((a, i) => {
		// Springer puts the keywords inside the abstract.
		const inner = i ? undefined : keywords.find((k) => k.from > a.from && k.to < a.to);
		if (i || !v.abstract) edit(a, inner && words.length ? inner.text : "");
		else edit(a, inner && words.length ? a.text.replace(/\n\\end\{abstract\}$/, () => `\n${inner.text}\n\\end{abstract}`) : a.text);
	});
	keywords.forEach((k, i) => edit(k, i || !words.length ? "" : k.text));

	const who = commands(t, mask, "author|SetAuthors", 3, start).filter((c) => c.args.length);
	if (who.length) {
		const lni = who[0].args.length === 3 && mask.includes("\\affil");
		const block = authorBlock(mask.slice(0, start), authorsOf(v), lni);
		who.forEach((c, i) => edit(lni ? c : commands(t, mask, "author|SetAuthors", 1, start).find((x) => x.from === c.from)!, i ? "" : block));
		const short = v.authors.length > 2 ? `${v.esc(v.authors[0])} et al.` : v.authors.map(v.esc).join(" and ");
		commands(t, mask, "shorttitle|shortauthors", 1, start).forEach((c) => { const n = /^\\\w+/.exec(mask.slice(c.from))![0]; if (c.args.length) edit(c, `${n}{${n === "\\shorttitle" ? v.title : short}}`); });
		if (/\\institution\b/.test(mask.slice(0, start)) && authorsOf(v).some((a) => !a.country)) warnings.push("This template needs a country for each author. Add a “country” property to the note.");
		for (const [names, n] of AUTHOR_PARTS) for (const c of commands(t, mask, names, n, start)) if (c.args.length >= Math.min(n, 1)) edit(c, "");
		const re = /\\renewcommand\*?\s*\{?\s*\\(?:shortauthors|shorttitle)\s*\}?\s*(?=\{)/g;
		for (let m = re.exec(mask); m && m.index < start; m = re.exec(mask)) edit({ from: m.index, to: closing(mask, re.lastIndex) }, "");
	} else if (v.authors.length) warnings.push("The template has no \\author, so the author was left out.");

	for (const r of environments(mask, SAMPLE_ENV, start)) if (r.from > begin) edit(r, "");
	for (const c of commands(t, mask, "ccsdesc|received|versionfootnote", 1, start)) edit(c, "");
	for (const c of commands(t, mask, "date", 1, start)) if (c.args[0]?.trim() && !/^\s*\\today\s*$/.test(c.args[0])) edit(c, `\\date{${v.date}}`);
	// The sample's names must not end up in the details of the PDF.
	const info: Record<string, string> = { pdftitle: v.title, pdfauthor: v.authors.map(v.esc).join(", "), pdfkeywords: words.join(", "), pdfsubject: "" };
	for (const m of mask.slice(0, start).matchAll(/\b(pdftitle|pdfauthor|pdfkeywords|pdfsubject)\s*=\s*(?=\{)/g)) {
		const from = m.index! + m[0].length, to = closing(mask, from);
		if (to > 0) edit({ from, to }, `{${info[m[1]]}}`);
	}
	if (/\\begin\{titlepage\}/.test(mask.slice(0, start))) warnings.push("The template has its own title page. Check the names and dates on it.");
	if (commands(t, mask, OWN_DETAILS, 0, start).length) warnings.push("The template's own details, such as the name of the conference or journal, were kept. Check them before you submit.");

	edits.sort((a, b) => b.from - a.from);
	let head = t.slice(0, begin), front = t.slice(begin, start);
	for (const e of edits) {
		if (e.from >= begin) front = front.slice(0, e.from - begin) + e.text + front.slice(e.to - begin);
		else head = head.slice(0, e.from) + e.text + head.slice(e.to);
	}
	head = head.split(MARK).join(v.abstract);
	front = withoutText(front).split(MARK).join(v.abstract);
	if (v.abstract && !abstracts.length) front += `\n\\begin{abstract}\n${v.abstract}\n\\end{abstract}\n`;

	// Close what the sample opened before its text, such as multicols.
	const open: string[] = [];
	for (const m of mask.slice(begin, start).matchAll(/\\(begin|end)\{([^}]+)\}/g)) if (m[1] === "begin") open.push(m[2]); else open.splice(open.lastIndexOf(m[2]) >>> 0, 1);
	const refs = ([] as unknown[]).concat(v.properties.references ?? []).map((r) => v.esc(plain(r).trim())).filter(Boolean);
	const tail = (refs.length ? `\n\\begin{thebibliography}{${"0".repeat(String(refs.length).length)}}\n${refs.map((r, i) => `\\bibitem{ref${i + 1}} ${r}\n`).join("\n")}\n\\end{thebibliography}\n` : "") + open.reverse().map((n) => `\n\\end{${n}}`).join("") + "\n\\end{document}\n";
	const shell = head + front + tail;
	const at = head.lastIndexOf("\\begin{document}");
	// The references are numbered, which natbib refuses in a style that cites by name and year.
	const setup = packages(shell) + (refs.length ? "\n\\ifdefined\\setcitestyle\\setcitestyle{numbers,square}\\fi" : "");
	let content = v.content;
	// Line numbers in the AAS journals' class break tables.
	if (/\{aastex/.test(mask)) content = content.replace(/(\\par\\medskip)\\noindent\n(\\begin\{tabularx\}[\s\S]*?\\end\{tabularx\}\\par)/g, "$1{\\ifdefined\\nolinenumbers\\nolinenumbers\\fi\\noindent\n$2}");
	return { tex: `${head.slice(0, at)}${setup}\n${head.slice(at)}${front.trimEnd()}\n\n${content}\n${tail}`, shell, warnings };
}

/** Drops loose paragraphs of sample text between the title and the first heading. */
function withoutText(front: string): string {
	const mask = maskOf(front);
	let out = "", from = 0, depth = 0;
	const flush = (to: number) => {
		const m = mask.slice(from, to);
		if (!/^\s*(?:[\p{L}\p{N}“"'(]|\\(?:lipsum|blindtext|Blindtext|noindent)(?![a-zA-Z]))/u.test(m) || /\\(maketitle|tableofcontents|title|author)(?![a-zA-Z])/.test(m)) out += front.slice(from, to);
		from = to;
	};
	for (let i = 0; i < mask.length; i++) {
		if (mask.startsWith("\\begin{", i)) depth++;
		else if (mask.startsWith("\\end{", i)) depth--;
		if (mask[i] === "\\") { i++; continue; }
		if (mask[i] === "{") depth++;
		else if (mask[i] === "}") depth--;
		else if (mask[i] === "\n" && depth <= 0 && /^\n[ \t]*\n/.test(mask.slice(i, i + 80))) flush(i);
	}
	flush(mask.length);
	return out;
}
