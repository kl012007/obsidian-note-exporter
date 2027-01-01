import { App, TFile, normalizePath, resolveSubpath } from "obsidian";
import { makeDocx } from "./docx";
import { compile } from "./compile";
import { LatexOptions, toLatex } from "./latex";
import { PageDoc, buildPageDoc, standaloneHtml } from "./page";
import { Layout, layoutPages, onPage, outlineOf, sliceElement } from "./paginate";
import { PdfWriter } from "./pdf";
import { MAX_PIXELS, canvasBytes, freeCanvas, rasterize } from "./raster";
import { cleanSource, renderBook, renderNote, titleNeeded, withoutTitle } from "./render";
import { answerBlock, answerSheet } from "./napkin";
import { BookPage, asPages } from "./defter";
import { dropNoteEmbeds, noteHead, plain } from "./note";
import { isPandocTemplate, partialNames } from "./pandoc";
import { ExportJob, ExportSettings, PAGE_SIZES, qualityOf } from "./settings";
import { fixSvg } from "./svg";
import { isSample, sampleHeadings, sampleInputs } from "./sample";
import { DEFAULT_TEMPLATE, fillTemplate, templateFiles, templateSource } from "./template";
import { Progress, bufToBase64, mimeFor, stripControl } from "./util";
import { ZipEntry, makeZip } from "./zip";

export interface Output { name: string; blob: Blob }
export interface ExportResult { files: TFile[]; blobs: Output[]; warnings: string[]; pages?: number }

export function pageGeometry(s: ExportSettings) {
	const [a, b] = PAGE_SIZES[s.pageSize]?.mm || PAGE_SIZES.a4.mm;
	const px = (mm: number) => (mm * 96) / 25.4;
	const w = Math.round(px(s.landscape ? b : a)), h = Math.round(px(s.landscape ? a : b)), margin = Math.round(px(s.marginMm));
	return { w, h, margin, cw: w - margin * 2, ch: h - margin * 2 };
}

export async function exportNote(app: App, file: TFile, s: ExportJob, progress: Progress): Promise<ExportResult> {
	const book = asPages(app, file, s);
	const source = await app.vault.read(file), viaLatex = s.format === "tex" || (s.format === "pdf" && s.pdfWith === "latex" && !book);
	let md = cleanSource(viaLatex ? answerSheet(app, source) : source);
	if (!s.includeEmbeds) md = dropNoteEmbeds(app, file, md);
	const name = file.basename, head = noteHead(app, file, s);
	const title = head.title || name, author = head.authors.join(", ");
	const geo = pageGeometry(s);
	let outputs: Output[] = [];
	let warnings: string[] = [];
	let pages: number | undefined;

	if (s.format === "tex") {
		const r = await latex(app, file, md, s, progress);
		warnings = r.warnings;
		outputs = [r.files.length > 1 ? { name: name + " (LaTeX).zip", blob: makeZip(r.files) } : { name: name + ".tex", blob: new Blob([r.files[0].data as string], { type: "text/x-tex" }) }];
	} else if (viaLatex) {
		const r = await latex(app, file, md, s, progress);
		const made = await compile(r.files, s.onlineLatex ? s.onlineLatexUrl : "", progress);
		warnings = [...r.warnings, ...made.warnings];
		pages = made.pages;
		outputs = [{ name: name + ".pdf", blob: new Blob([made.pdf as BlobPart], { type: "application/pdf" }) }];
	}
	else if (book) {
		const snap = await renderBook(app, file, s, progress);
		warnings = snap.warnings;
		pages = snap.pages.length;
		progress.set("Laying out…");
		const p = await buildPageDoc(app, snap, Math.ceil(Math.max(...snap.pages.map((x) => x.w))), Infinity, s.fontSize, s.useSnippets);
		try {
			if (s.format === "html") outputs = [{ name: name + ".html", blob: new Blob([standaloneHtml(p, name, author)], { type: "text/html" }) }];
			else { const r = await bookPages(p, snap.pages, name, author, s, progress); warnings.push(...r.warnings); outputs = r.outputs; }
		} finally { p.destroy(); }
	}
	else {
		const snap = await renderNote(app, file, fixSvg(md), s, { title: head.title, author }, geo.cw, progress);
		warnings = snap.warnings;
		progress.set("Laying out…");
		const paged = s.format === "pdf" || s.format === "docx";
		const p = await buildPageDoc(app, snap, geo.cw, paged ? geo.ch - 8 : Infinity, s.fontSize, s.useSnippets);
		try {
			if (s.format === "html") outputs = [{ name: name + ".html", blob: new Blob([standaloneHtml(p, title, author)], { type: "text/html" }) }];
			else if (s.format === "docx") {
				const d = await makeDocx(p, { title, author }, geo, s.fontSize, progress);
				outputs = [{ name: name + ".docx", blob: d.blob }];
			} else if (s.format === "png") outputs = await png(p, name, s, progress);
			else { const r = await pdf(p, { title, author }, s, geo, progress); pages = r.pages; warnings.push(...r.warnings); outputs = [{ name: name + ".pdf", blob: r.blob }]; }
		} finally { p.destroy(); }
	}
	progress.check();
	progress.set("Saving…");
	const files: TFile[] = [];
	for (const o of outputs) files.push(await save(app, file, s.folder, o));
	return { files, blobs: outputs, warnings: Array.from(new Set(warnings)), pages };
}

export async function pdf(p: PageDoc, meta: { title: string; author: string }, s: ExportSettings, geo: ReturnType<typeof pageGeometry>, progress: Progress) {
	const bg = p.win.getComputedStyle(p.doc.body).backgroundColor;
	const paper = !bg || bg === "rgba(0, 0, 0, 0)" || bg === "transparent" ? "#ffffff" : bg;
	const ink = p.win.getComputedStyle(p.doc.body).color;
	const layout = layoutPages(p, geo.ch, true);
	const quality = qualityOf(s), warnings: string[] = [];
	const scale = Math.min(quality.scale, Math.sqrt(MAX_PIXELS / (geo.w * geo.h)));
	if (scale < quality.scale) warnings.push(`Pages were drawn at ${Math.round(scale * 96)} dpi, the most this device can handle at this page size. You asked for ${Math.round(quality.scale * 96)} dpi.`);
	const out = new PdfWriter(geo.w, geo.h);
	const total = layout.slices.length;
	for (let i = 0; i < total; i++) {
		progress.check();
		progress.set(`Drawing page ${i + 1} of ${total}…`);
		const { y0, y1 } = layout.slices[i];
		const part = sliceElement(p, y0, y1);
		let c: HTMLCanvasElement;
		try { c = await rasterize(p, part.el, geo.cw, y1 - y0, scale, null); } finally { part.done(); }
		const page = document.createElement("canvas");
		page.width = Math.round(geo.w * scale);
		page.height = Math.round(geo.h * scale);
		const ctx = page.getContext("2d");
		if (!ctx) throw new Error("Not enough memory to draw the page. Try a lower quality.");
		ctx.fillStyle = paper;
		ctx.fillRect(0, 0, page.width, page.height);
		ctx.drawImage(c, Math.round(geo.margin * scale), Math.round(geo.margin * scale));
		freeCanvas(c);
		const { text, links } = onPage(layout, i, geo.margin, geo.margin);
		if (s.pageNumbers && geo.margin >= 24) {
			const label = `${i + 1} / ${total}`;
			ctx.fillStyle = ink;
			ctx.globalAlpha = 0.6;
			ctx.font = `${10 * scale}px sans-serif`;
			ctx.textAlign = "center";
			ctx.fillText(label, page.width / 2, (geo.h - geo.margin / 2 + 4) * scale);
			const tw = ctx.measureText(label).width / scale;
			text.push({ text: label, x: geo.w / 2 - tw / 2, y: geo.h - geo.margin / 2 - 6, w: tw, h: 12 });
		}
		out.addPage({ jpeg: await canvasBytes(page, "image/jpeg", quality.jpeg), pxW: page.width, pxH: page.height, text, links });
		freeCanvas(page);
	}
	return { blob: out.finish(meta, outlineOf(layout, geo.margin)), pages: total, warnings };
}

/** A PDF or pictures in which each page of a notebook keeps its own size. */
async function bookPages(p: PageDoc, pages: BookPage[], name: string, author: string, s: ExportSettings, progress: Progress): Promise<{ outputs: Output[]; warnings: string[] }> {
	const quality = qualityOf(s), warnings: string[] = [], outputs: Output[] = [], asPdf = s.format === "pdf";
	const top = p.root.getBoundingClientRect().top;
	const boxes = Array.from(p.root.children).map((e) => { const r = e.getBoundingClientRect(); return { y0: r.top - top, y1: r.bottom - top, w: Math.round(r.width), h: Math.round(r.height) }; });
	const layout: Layout = { ...layoutPages(p, Infinity, asPdf), slices: boxes };
	const out = new PdfWriter(boxes[0].w, boxes[0].h);
	let lowest = quality.scale;
	for (const [i, { y0, y1, w, h }] of boxes.entries()) {
		progress.check();
		progress.set(`Drawing page ${i + 1} of ${boxes.length}…`);
		const scale = Math.min(quality.scale, Math.sqrt(MAX_PIXELS / (w * h)));
		lowest = Math.min(lowest, scale);
		const part = sliceElement(p, y0, y1);
		part.el.style.width = w + "px";
		let c: HTMLCanvasElement;
		// A PDF has no see-through parts, so the corners of a cover get white paper behind them.
		try { c = await rasterize(p, part.el, w, h, scale, asPdf ? "#ffffff" : null); } finally { part.done(); }
		if (asPdf) out.addPage({ jpeg: await canvasBytes(c, "image/jpeg", quality.jpeg), pxW: c.width, pxH: c.height, size: { w, h }, ...onPage(layout, i, 0, 0) });
		else outputs.push({ name: `${boxes.length > 1 ? `${name} ${String(i + 1).padStart(String(boxes.length).length, "0")} - ${fileName(pages[i].title)}` : name}.png`, blob: new Blob([await canvasBytes(c, "image/png") as BlobPart], { type: "image/png" }) });
		freeCanvas(c);
	}
	if (lowest < quality.scale) warnings.push(`Some pages were drawn at ${Math.round(lowest * 96)} dpi, the most this device can handle at their size. You asked for ${Math.round(quality.scale * 96)} dpi.`);
	if (asPdf) {
		const several = new Set(pages.map((x) => x.part)).size > 1;
		const outline = pages.flatMap((x, page) => [
			...(several && x.part !== pages[page - 1]?.part ? [{ title: x.part, level: 1, page, y: 0 }] : []),
			{ title: x.title, level: several ? 2 : 1, page, y: 0 },
		]);
		outputs.push({ name: name + ".pdf", blob: out.finish({ title: name, author }, outline) });
	}
	return { outputs, warnings };
}

/** Without the signs that can't be in the name of a file. */
const fileName = (text: string) => text.replace(/[\\/:*?"<>|#^[\]]+/g, "-").trim();

async function png(p: PageDoc, title: string, s: ExportSettings, progress: Progress): Promise<Output[]> {
	const pad = 24, scale = qualityOf(s).scale;
	const bg = p.win.getComputedStyle(p.doc.body).backgroundColor;
	const maxH = Math.floor(Math.min(MAX_PIXELS / (scale * scale * (p.width + pad * 2)), 16000 / scale)) - pad * 2;
	const layout = layoutPages(p, maxH, false);
	const out: Output[] = [];
	for (let i = 0; i < layout.slices.length; i++) {
		progress.check();
		progress.set(`Drawing image ${i + 1} of ${layout.slices.length}…`);
		const { y0, y1 } = layout.slices[i];
		const part = sliceElement(p, y0, y1);
		let c: HTMLCanvasElement;
		try { c = await rasterize(p, part.el, p.width, y1 - y0, scale, null); } finally { part.done(); }
		const page = document.createElement("canvas");
		page.width = c.width + Math.round(pad * 2 * scale);
		page.height = c.height + Math.round(pad * 2 * scale);
		const ctx = page.getContext("2d");
		if (!ctx) throw new Error("Not enough memory to draw the image. Try a lower quality.");
		ctx.fillStyle = bg && bg !== "rgba(0, 0, 0, 0)" ? bg : "#fff";
		ctx.fillRect(0, 0, page.width, page.height);
		ctx.drawImage(c, Math.round(pad * scale), Math.round(pad * scale));
		freeCanvas(c);
		const name = layout.slices.length > 1 ? `${title} (${i + 1}).png` : `${title}.png`;
		out.push({ name, blob: new Blob([await canvasBytes(page, "image/png") as BlobPart], { type: "image/png" }) });
		freeCanvas(page);
	}
	return out;
}

/** Returns main.tex, followed by the pictures and template files that it needs. */
async function latex(app: App, file: TFile, md: string, s: ExportJob, progress: Progress): Promise<{ files: ZipEntry[]; warnings: string[] }> {
	progress.set("Converting to LaTeX…");
	const found = s.texTemplate ? app.vault.getAbstractFileByPath(s.texTemplate) : null;
	const chosen = found instanceof TFile ? found : null;
	if (s.texTemplate && !chosen) throw new Error(`LaTeX template not found: ${s.texTemplate}`);
	let template = chosen ? templateSource(await app.vault.read(chosen), chosen.extension === "md") : DEFAULT_TEMPLATE;
	const pandoc = isPandocTemplate(template);
	const { title, authors, properties } = noteHead(app, file, s);
	if (!chosen && !title) template = template.replace(/^\\(title|author|date)\{.*\n/gm, "").replace("\\maketitle\n", authors.length ? "{{author}}\n" : "");
	const dir = chosen?.parent && chosen.parent.path !== "/" ? chosen.parent.path + "/" : "";
	const whole = chosen && !pandoc ? await inlineInputs(app, dir, template) : template;
	const sample = !!chosen && !pandoc && isSample(whole);
	if (sample) template = whole;
	const { partials, missing } = pandoc ? await loadPartials(app, dir, template, chosen!.extension) : { partials: new Map<string, string>(), missing: [] };
	// The template prints the title, so a matching first heading would repeat it.
	const printed = title && /\{\{\s*title\s*\}\}|\$\s*title\s*\$|\$\{\s*title\s*\}/i.test([template, ...partials.values()].join("\n"));
	const headings = sample ? sampleHeadings(template) : null;
	let source = (printed || (sample && title)) && (!titleNeeded(md, title) || !titleNeeded(md, file.basename)) ? withoutTitle(md) : md;
	// In a sample paper the abstract has its own place, so an "Abstract" heading in the note goes there.
	let abstract = typeof properties.abstract === "string" ? properties.abstract : "";
	if (sample && !abstract) [source, abstract] = takeAbstract(source);

	const images = new Map<string, TFile | string>();
	const names = new Map<string, string>();
	const add = (key: string, from: TFile | string, ext: string) => {
		const old = names.get(key);
		if (old) return old;
		const n = `images/image${names.size + 1}.${ext}`;
		names.set(key, n);
		images.set(n, from);
		return n;
	};
	const options: LatexOptions = {
		chapters: headings?.chapters,
		// Pandoc always writes \section, and its templates turn the numbers off themselves.
		numbered: s.texNumbered || !!headings?.numbered || (pandoc && /numbersections/.test([template, ...partials.values()].join("\n"))),
		footnotes: s.includeFootnotes,
		svg: (code) => add("svg:" + code, code, "png"),
		answers: (lang, lines) => answerBlock(app, lang, lines),
		image(target) {
			let t = target.split(/[?#]/)[0];
			try { t = decodeURIComponent(t); } catch { /* as is */ }
			const f = app.metadataCache.getFirstLinkpathDest(t, file.path);
			return f ? add(f.path, f, /^(png|jpe?g)$/i.test(f.extension) ? f.extension.toLowerCase() : "png") : null;
		},
	};
	const conv = toLatex(await expandEmbeds(app, file, source), options);
	const filled = fillTemplate(template, {
		content: conv.body, extra: conv.preamble, paper: s.pageSize, margin: `${s.marginMm}mm${s.landscape ? ",landscape" : ""}`,
		title, authors, properties, numbered: s.texNumbered, partials, abstract: abstract ? toLatex(abstract, options).body : "", convert: (t) => toLatex(t, options).body,
	});
	const warnings = [...conv.warnings, ...filled.warnings];
	if (missing.length) warnings.push(`This Pandoc template includes other files, which were not found next to it: ${missing.join(", ")}. Those parts were left out.`);
	let tex = filled.tex;
	const entries: ZipEntry[] = [];
	for (const [n, from] of images) {
		progress.check();
		const name = typeof from === "string" ? "SVG drawing" : from.name;
		try {
			const keep = typeof from !== "string" && /^(png|jpe?g)$/i.test(from.extension);
			const isSvg = typeof from === "string" || from.extension.toLowerCase() === "svg";
			let data = typeof from === "string" ? new Uint8Array() : new Uint8Array(await app.vault.readBinary(from));
			const im = new Image();
			im.src = isSvg ? svgUrl(typeof from === "string" ? from : new TextDecoder().decode(data)) : `data:${mimeFor(name)};base64,${bufToBase64(data)}`;
			await im.decode();
			const w = im.naturalWidth || 300, h = im.naturalHeight || 150;
			// Same size as on screen. The template never lets a picture get wider than the page.
			tex = tex.split(`[scale=1]{${n}}`).join(`[width=${Math.round(w * 0.75)}pt]{${n}}`);
			if (!keep) {
				const k = Math.min(isSvg ? 3 : 1, Math.sqrt(MAX_PIXELS / (w * h)));
				const c = document.createElement("canvas");
				c.width = Math.max(1, Math.round(w * k));
				c.height = Math.max(1, Math.round(h * k));
				c.getContext("2d")!.drawImage(im, 0, 0, c.width, c.height);
				data = await canvasBytes(c, "image/png") as typeof data;
				freeCanvas(c);
			}
			entries.push({ name: n, data });
		} catch {
			warnings.push(`Image could not be converted: ${name}`);
			tex = tex.split(`\\adjustbox{max width=\\linewidth}{\\includegraphics[scale=1]{${n}}}`).join("\\emph{[Image]}");
		}
	}
	// Class files, logos and similar that sit next to the template.
	const named = new Set(Object.values(properties).flat().map(plain));
	if (chosen) {
		// A class or style file can need more files that sit next to it.
		const queue = templateFiles(filled.shell), seen = new Set<string>();
		for (let next = queue.shift(); next; next = queue.shift()) {
			const name = next.replace(/^(\.\/)+/, "");
			if (seen.has(name)) continue;
			seen.add(name);
			let path = normalizePath(dir + name);
			// A logo or bibliography named in a note property can be anywhere in the vault.
			if (named.has(name) && !(await app.vault.adapter.exists(path))) path = app.metadataCache.getFirstLinkpathDest(name, file.path)?.path || path;
			if (path === chosen.path || entries.some((e) => e.name === name)) continue;
			const st = await app.vault.adapter.stat(path);
			if (!st || st.type !== "file") continue;
			const data = new Uint8Array(await app.vault.adapter.readBinary(path));
			entries.push({ name, data });
			if (/\.(cls|sty|tex)$/i.test(name)) queue.push(...templateFiles(new TextDecoder().decode(data)));
		}
	}
	return { files: [{ name: "main.tex", data: tex }, ...entries], warnings };
}

/** Puts the text of \\input files into a sample paper, because the title or abstract is often in one of them. */
async function inlineInputs(app: App, dir: string, template: string, depth = 0): Promise<string> {
	let out = template;
	if (depth < 5) for (const i of sampleInputs(template).reverse()) {
		const name = i.name.replace(/^(\.\/)+/, "");
		if (!name || /[{}\\]/.test(name) || name.startsWith("/") || name.split("/").includes("..")) continue;
		let text = "";
		for (const n of [name, name + ".tex"]) {
			const st = await app.vault.adapter.stat(normalizePath(dir + n));
			if (st?.type === "file") { text = (await app.vault.adapter.read(normalizePath(dir + n))).replace(/\\endinput[\s\S]*$/, ""); break; }
		}
		out = out.slice(0, i.from) + text + "\n" + out.slice(i.to);
	}
	return out === template ? out : inlineInputs(app, dir, out, depth + 1);
}

/** Splits off the part of a note under a heading called "Abstract". */
function takeAbstract(md: string): [string, string] {
	const lines = md.split("\n");
	let fence = false, from = -1, to = lines.length;
	for (let i = 0; i < lines.length; i++) {
		if (/^\s*(```|~~~)/.test(lines[i])) fence = !fence;
		if (fence || !/^#{1,6}\s/.test(lines[i])) continue;
		if (from >= 0) { to = i; break; }
		if (/^#{1,6}\s+(abstract|özet)\s*#*\s*$/i.test(lines[i])) from = i;
	}
	if (from < 0) return [md, ""];
	return [[...lines.slice(0, from), ...lines.slice(to)].join("\n"), lines.slice(from + 1, to).join("\n").trim()];
}

/** Reads the files that a Pandoc template includes with $name()$. Like Pandoc, looks for them next to the template. */
async function loadPartials(app: App, dir: string, template: string, ext: string): Promise<{ partials: Map<string, string>; missing: string[] }> {
	const partials = new Map<string, string>(), missing: string[] = [];
	const queue = partialNames(template);
	for (let name = queue.shift(); name; name = queue.shift()) {
		if (partials.has(name)) continue;
		partials.set(name, "");
		const tries = name.split("/").includes("..") ? [] : /\.\w+$/.test(name) ? [name] : [ext, "latex", "tex", "md"].map((e) => `${name}.${e}`);
		let found = "";
		for (const t of tries) if (!found && (await app.vault.adapter.exists(normalizePath(dir + t)))) found = normalizePath(dir + t);
		if (!found) { missing.push(name); continue; }
		const text = templateSource(await app.vault.adapter.read(found), found.endsWith(".md")).replace(/\r\n?/g, "\n");
		partials.set(name, text);
		queue.push(...partialNames(text));
	}
	return { partials, missing };
}

/** Makes SVG code loadable as a picture: valid XML, with a namespace and a size. */
function svgUrl(code: string): string {
	let el: Element | null = new DOMParser().parseFromString(code, "image/svg+xml").documentElement;
	// SVG in a note often has no xmlns, which only the HTML parser forgives.
	if (el.namespaceURI !== "http://www.w3.org/2000/svg" || el.nodeName.toLowerCase() !== "svg" || el.querySelector("parsererror")) el = new DOMParser().parseFromString(code, "text/html").querySelector("svg");
	if (!el) throw new Error("Not an SVG");
	const px = (v: string | null) => (v && /^\s*[\d.]+(px)?\s*$/.test(v) ? parseFloat(v) : 0);
	const box = (el.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
	const bw = box.length === 4 && box[2] > 0 ? box[2] : 0, bh = box.length === 4 && box[3] > 0 ? box[3] : 0;
	let w = px(el.getAttribute("width")), h = px(el.getAttribute("height"));
	if (!w && !h) { w = bw || 300; h = bh || 150; }
	else if (!w) w = bw && bh ? (h * bw) / bh : 300;
	else if (!h) h = bw && bh ? (w * bh) / bw : 150;
	el.setAttribute("width", String(w));
	el.setAttribute("height", String(h));
	return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(stripControl(new XMLSerializer().serializeToString(el)));
}

/** Replaces ![[note]] lines with the text of that note, as Obsidian shows it. */
async function expandEmbeds(app: App, file: TFile, md: string, depth = 0): Promise<string> {
	if (depth > 4) return md;
	const out: string[] = [];
	let fence = "";
	for (const line of md.split("\n")) {
		const f = /^\s*(`{3,}|~{3,})/.exec(line);
		if (f) fence = fence ? (line.trim().startsWith(fence) ? "" : fence) : f[1];
		const m = !fence && /^\s*!\[\[([^\]|#]*)(#[^\]|]*)?(?:\|[^\]]*)?\]\]\s*$/.exec(line);
		const t = m && (m[1] ? app.metadataCache.getFirstLinkpathDest(m[1].trim(), file.path) : null);
		if (!m || !t || t.extension !== "md" || t === file) { out.push(line); continue; }
		let text = await app.vault.cachedRead(t);
		const cache = app.metadataCache.getFileCache(t);
		const part = m[2] && cache ? resolveSubpath(cache, m[2]) : null;
		// A part always starts and ends with whole lines.
		text = part ? answerSheet(app, text, part.start.line, part.end ? part.end.line + (part.end.col ? 1 : 0) : undefined) : cleanSource(answerSheet(app, text));
		out.push("", await expandEmbeds(app, t, text.trim(), depth + 1), "");
	}
	return out.join("\n");
}

/** Saves next to earlier exports without ever replacing one. */
async function save(app: App, note: TFile, folder: string, o: Output): Promise<TFile> {
	const dir = folder ? normalizePath(folder) : note.parent && note.parent.path !== "/" ? note.parent.path : "";
	if (dir && !(await app.vault.adapter.exists(dir))) await app.vault.createFolder(dir);
	const dot = o.name.lastIndexOf(".");
	const base = o.name.slice(0, dot), ext = o.name.slice(dot);
	let path = "";
	for (let i = 1; ; i++) {
		path = normalizePath((dir ? dir + "/" : "") + base + (i > 1 ? ` ${i}` : "") + ext);
		if (!(await app.vault.adapter.exists(path))) break;
	}
	return app.vault.createBinary(path, await o.blob.arrayBuffer());
}
