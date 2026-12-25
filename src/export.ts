import { App, TFile, normalizePath, resolveSubpath } from "obsidian";
import { makeDocx } from "./docx";
import { toLatex } from "./latex";
import { PageDoc, buildPageDoc, standaloneHtml } from "./page";
import { layoutPages, onPage, outlineOf, sliceElement } from "./paginate";
import { PdfWriter } from "./pdf";
import { MAX_PIXELS, canvasBytes, freeCanvas, rasterize } from "./raster";
import { cleanSource, renderNote, titleNeeded } from "./render";
import { ExportSettings, PAGE_SIZES } from "./settings";
import { Progress, mimeFor } from "./util";
import { ZipEntry, makeZip } from "./zip";

export interface Output { name: string; blob: Blob }
export interface ExportResult { files: TFile[]; blobs: Output[]; warnings: string[]; pages?: number }

export function pageGeometry(s: ExportSettings) {
	const [a, b] = PAGE_SIZES[s.pageSize]?.mm || PAGE_SIZES.a4.mm;
	const px = (mm: number) => (mm * 96) / 25.4;
	const w = Math.round(px(s.landscape ? b : a)), h = Math.round(px(s.landscape ? a : b)), margin = Math.round(px(s.marginMm));
	return { w, h, margin, cw: w - margin * 2, ch: h - margin * 2 };
}

export async function exportNote(app: App, file: TFile, s: ExportSettings, progress: Progress): Promise<ExportResult> {
	const md = cleanSource(await app.vault.read(file));
	const title = file.basename;
	const geo = pageGeometry(s);
	let outputs: Output[] = [];
	let warnings: string[] = [];
	let pages: number | undefined;

	if (s.format === "tex") ({ outputs, warnings } = await latex(app, file, md, s, progress));
	else {
		const snap = await renderNote(app, file, md, s, geo.cw, progress);
		warnings = snap.warnings;
		progress.set("Laying out…");
		const paged = s.format === "pdf" || s.format === "docx";
		const p = await buildPageDoc(app, snap, geo.cw, paged ? geo.ch - 8 : Infinity, s.fontSize, s.useSnippets);
		try {
			if (s.format === "html") outputs = [{ name: title + ".html", blob: new Blob([standaloneHtml(p, title)], { type: "text/html" }) }];
			else if (s.format === "docx") {
				const d = await makeDocx(p, title, geo, s.fontSize, progress);
				outputs = [{ name: title + ".docx", blob: d.blob }];
			} else if (s.format === "png") outputs = await png(p, title, s, progress);
			else { const r = await pdf(p, title, s, geo, progress); pages = r.pages; outputs = [{ name: title + ".pdf", blob: r.blob }]; }
		} finally { p.destroy(); }
	}
	progress.check();
	progress.set("Saving…");
	const files: TFile[] = [];
	for (const o of outputs) files.push(await save(app, file, s.folder, o));
	return { files, blobs: outputs, warnings: Array.from(new Set(warnings)), pages };
}

export async function pdf(p: PageDoc, title: string, s: ExportSettings, geo: ReturnType<typeof pageGeometry>, progress: Progress) {
	const bg = p.win.getComputedStyle(p.doc.body).backgroundColor;
	const paper = !bg || bg === "rgba(0, 0, 0, 0)" || bg === "transparent" ? "#ffffff" : bg;
	const ink = p.win.getComputedStyle(p.doc.body).color;
	const layout = layoutPages(p, geo.ch, true);
	const scale = Math.min(parseFloat(s.quality), Math.sqrt(MAX_PIXELS / (geo.w * geo.h)));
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
		out.addPage({ jpeg: await canvasBytes(page, "image/jpeg", 0.92), pxW: page.width, pxH: page.height, text, links });
		freeCanvas(page);
	}
	return { blob: out.finish(title, outlineOf(layout, geo.margin)), pages: total };
}

async function png(p: PageDoc, title: string, s: ExportSettings, progress: Progress): Promise<Output[]> {
	const pad = 24, scale = parseFloat(s.quality);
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

async function latex(app: App, file: TFile, md: string, s: ExportSettings, progress: Progress): Promise<{ outputs: Output[]; warnings: string[] }> {
	progress.set("Converting to LaTeX…");
	const images = new Map<string, TFile>();
	const names = new Map<string, string>();
	const conv = toLatex(await expandEmbeds(app, file, md), {
		title: s.showTitle && titleNeeded(md, file.basename) ? file.basename : undefined,
		paper: s.pageSize, landscape: s.landscape, marginMm: s.marginMm,
		image(target) {
			let t = target.split(/[?#]/)[0];
			try { t = decodeURIComponent(t); } catch { /* as is */ }
			const f = app.metadataCache.getFirstLinkpathDest(t, file.path);
			if (!f) return null;
			const old = names.get(f.path);
			if (old) return old;
			const ext = /^(png|jpe?g)$/i.test(f.extension) ? f.extension.toLowerCase() : "png";
			const n = `images/image${names.size + 1}.${ext}`;
			names.set(f.path, n);
			images.set(n, f);
			return n;
		},
	});
	const warnings = conv.warnings;
	let tex = conv.tex;
	if (!images.size) return { outputs: [{ name: file.basename + ".tex", blob: new Blob([tex], { type: "text/x-tex" }) }], warnings };
	const entries: ZipEntry[] = [];
	for (const [n, f] of images) {
		progress.check();
		let data = new Uint8Array(await app.vault.readBinary(f));
		const url = URL.createObjectURL(new Blob([data], { type: mimeFor(f.path) }));
		try {
			const im = new Image();
			im.src = url;
			await im.decode();
			const w = im.naturalWidth || 600, h = im.naturalHeight || 400;
			// Same size as on screen, but never wider than the page.
			const pt = Math.round(w * 0.75);
			tex = tex.split(`[max width=\\linewidth]{${n}}`).join(`[width=${pt}pt,max width=\\linewidth]{${n}}`);
			if (!/^(png|jpe?g)$/i.test(f.extension)) {
				const k = Math.min(f.extension === "svg" ? 3 : 1, Math.sqrt(MAX_PIXELS / (w * h)));
				const c = document.createElement("canvas");
				c.width = w * k; c.height = h * k;
				c.getContext("2d")!.drawImage(im, 0, 0, c.width, c.height);
				data = await canvasBytes(c, "image/png") as typeof data;
				freeCanvas(c);
			}
		} catch { warnings.push(`Image could not be converted: ${f.name}`); } finally { URL.revokeObjectURL(url); }
		entries.push({ name: n, data });
	}
	entries.unshift({ name: "main.tex", data: tex });
	return { outputs: [{ name: file.basename + " (LaTeX).zip", blob: makeZip(entries) }], warnings };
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
		text = part ? text.slice(part.start.offset, part.end ? part.end.offset : undefined) : cleanSource(text);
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
