import { App } from "obsidian";
import { Snapshot } from "./render";
import { bufToBase64, escapeHtml, mimeFor, nextFrame, withTimeout } from "./util";

/** Undoes the app layout rules that would clip or offset an exported page. */
const BASE_CSS = `
html, body { height: auto !important; min-height: 0 !important; width: auto !important; overflow: visible !important; position: static !important; margin: 0 !important; padding: 0 !important; transform: none !important; contain: none !important; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
body { background: var(--background-primary) !important; color: var(--text-normal); }
.note-exporter-doc { position: static !important; width: auto !important; max-width: none !important; height: auto !important; min-height: 0 !important; padding: 0 !important; margin: 0 !important; overflow: visible !important; font-size: var(--font-text-size); background: transparent !important; user-select: text; -webkit-user-select: text; }
.note-exporter-doc * { animation: none !important; transition: none !important; content-visibility: visible !important; }
.note-exporter-doc > :first-child { margin-top: 0 !important; }
.note-exporter-doc:not(.is-book) img, .note-exporter-doc:not(.is-book) svg { max-width: 100%; }
.note-exporter-doc:not(.is-book) img:not([height]) { height: auto; }
.note-exporter-doc .block-language-tikz svg { height: auto; }
.note-exporter-doc pre, .note-exporter-doc pre code { white-space: pre-wrap !important; overflow-wrap: anywhere; overflow: visible !important; max-height: none !important; }
.note-exporter-doc .markdown-embed-content, .note-exporter-doc .markdown-embed { max-height: none !important; overflow: visible !important; }
.note-exporter-doc .markdown-preview-view { overflow: visible !important; height: auto !important; max-height: none !important; }
.note-exporter-doc mjx-container { overflow: visible !important; }
.note-exporter-doc .napkin-answer { cursor: auto !important; user-select: text !important; -webkit-user-select: text !important; }
.note-exporter-missing { display: inline-block; border: 1px dashed currentColor; border-radius: 4px; padding: 2px 8px; opacity: .7; font-size: .9em; }
.note-exporter-author { color: var(--text-muted); }
h1 + .note-exporter-author, .el-h1 + .note-exporter-author { margin-top: -0.4em; }
.page-break { height: 0; border: 0; margin: 0; }
`;

const STATE = /:(hover|active|focus|focus-visible|focus-within|target|visited|fullscreen)\b/;
const PSEUDO = /::?(before|after|first-line|first-letter|marker|placeholder|selection|backdrop|-webkit-[\w-]+|-moz-[\w-]+)(\([^)]*\))?/g;

function splitTop(sel: string): string[] {
	const out: string[] = [];
	let depth = 0, cur = "", quote = "";
	for (const ch of sel) {
		if (quote) { if (ch === quote) quote = ""; }
		else if (ch === '"' || ch === "'") quote = ch;
		else if (ch === "(" || ch === "[") depth++;
		else if (ch === ")" || ch === "]") depth--;
		else if (ch === "," && !depth) { out.push(cur.trim()); cur = ""; continue; }
		cur += ch;
	}
	if (cur.trim()) out.push(cur.trim());
	return out;
}

interface Face { family: string; css: string; base: string; weight: string; style: string }

/** Copies the app, theme and plugin CSS, keeping only rules that match something in the exported note. */
async function collectCss(app: App, doc: Document, useTheme: boolean): Promise<string> {
	const skip = new Set<unknown>();
	const cc = (app as any).customCss;
	if (!useTheme && cc) { skip.add(cc.styleEl); for (const e of cc.extraStyleEls || []) skip.add(e); }
	const faces: Face[] = [];
	const seen = new Map<string, boolean>();
	const matches = (part: string): boolean => {
		let v = seen.get(part);
		if (v !== undefined) return v;
		if (STATE.test(part.replace(/:not\([^)]*\)/g, ""))) v = false;
		else {
			const plain = part.replace(PSEUDO, "").trim();
			const q = !plain ? "*" : /[\s>+~]$/.test(plain) ? plain + "*" : plain;
			try { v = !!doc.querySelector(q); } catch { v = true; }
		}
		seen.set(part, v);
		return v;
	};
	const walk = (rules: CSSRuleList, base: string): string => {
		let out = "";
		for (const r of Array.from(rules)) {
			const kind = r.constructor.name;
			const any = r as any;
			if (typeof any.selectorText === "string" && any.style && kind !== "CSSPageRule") {
				const keep = splitTop(any.selectorText).filter(matches);
				if (!keep.length) continue;
				const css: string = r.cssText;
				const brace = css.indexOf("{", 0);
				out += (css.startsWith(any.selectorText) ? keep.join(", ") + " " + css.slice(any.selectorText.length).trim() : css.slice(0, brace) + css.slice(brace)) + "\n";
			} else if (r.type === 5) {
				faces.push({
					family: any.style.getPropertyValue("font-family").replace(/["']/g, "").trim().toLowerCase(), css: r.cssText, base,
					weight: any.style.getPropertyValue("font-weight") || "400", style: any.style.getPropertyValue("font-style") || "normal",
				});
			} else if (r.type === 4) {
				if (window.matchMedia(any.media.mediaText).matches) out += walk(any.cssRules, base);
			} else if (r.type === 3) {
				try { if (any.styleSheet && (!any.media.mediaText || window.matchMedia(any.media.mediaText).matches)) out += walk(any.styleSheet.cssRules, any.styleSheet.href || base); } catch { /* cross-origin */ }
			} else if (r.type === 7) continue;
			else if (any.cssRules && /^@(supports|layer|container)/.test(r.cssText)) {
				const inner = walk(any.cssRules, base);
				if (inner) out += r.cssText.slice(0, r.cssText.indexOf("{")) + "{\n" + inner + "}\n";
			} else if (/^@(property|layer|counter-style)/.test(r.cssText)) out += r.cssText + "\n";
		}
		return out;
	};
	let css = "";
	const sheets = [...Array.from(document.styleSheets), ...((document as any).adoptedStyleSheets || [])] as CSSStyleSheet[];
	for (const sh of sheets) {
		if (sh.disabled || (sh.ownerNode && skip.has(sh.ownerNode))) continue;
		try { css += walk(sh.cssRules, sh.href || document.baseURI); } catch { /* cross-origin sheet */ }
	}
	return (await fontCss(faces, css, doc)) + css;
}

const normWeight = (w: string) => (w === "normal" ? "400" : w === "bold" ? "700" : w);

async function fontCss(faces: Face[], css: string, doc: Document): Promise<string> {
	// A font the note uses has already been loaded by the app, because the note was just on screen.
	const loaded = new Set<string>();
	document.fonts?.forEach((f) => { if (f.status === "loaded") loaded.add(`${f.family.replace(/["']/g, "").toLowerCase()}|${normWeight(f.weight)}|${f.style}`); });
	const text = (css + doc.body.innerHTML.replace(/data:[^"')]+/g, "")).toLowerCase();
	let out = "";
	const done = new Set<string>();
	for (const f of faces) {
		if (!text.includes(f.family) || done.has(f.css)) continue;
		if (loaded.size && !loaded.has(`${f.family}|${normWeight(f.weight)}|${f.style}`)) continue;
		done.add(f.css);
		out += (await inlineUrls(f.css, f.base)) + "\n";
	}
	return out;
}

async function inlineUrls(css: string, base: string): Promise<string> {
	const re = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/g;
	const jobs = new Map<string, string>();
	let m: RegExpExecArray | null;
	while ((m = re.exec(css))) {
		const u = (m[1] ?? m[2] ?? m[3] ?? "").trim();
		if (!u || u.startsWith("data:") || u.startsWith("#") || jobs.has(u)) continue;
		try {
			const abs = new URL(u, base).href;
			const r = await withTimeout(fetch(abs), 8000, "Font");
			if (!r.ok) throw new Error();
			const b = await r.blob();
			jobs.set(u, `data:${mimeFor(abs) || b.type || "application/octet-stream"};base64,${bufToBase64(await b.arrayBuffer())}`);
		} catch { jobs.set(u, "data:,"); }
	}
	return css.replace(re, (all, a, b, c) => {
		const v = jobs.get((a ?? b ?? c ?? "").trim());
		return v ? `url("${v}")` : all;
	});
}

export interface PageDoc {
	frame: HTMLIFrameElement;
	doc: Document;
	win: Window;
	root: HTMLElement;
	css: string;
	width: number;
	/** Undoes nothing in the note; just removes the frame. */
	destroy(): void;
}

/** Lays the snapshot out in an isolated frame at the exact width of the printed area. */
export async function buildPageDoc(app: App, snap: Snapshot, width: number, maxMediaH: number, fontSize: number, useTheme: boolean): Promise<PageDoc> {
	const frame = document.createElement("iframe");
	frame.className = "note-exporter-frame";
	frame.style.width = width + "px";
	document.body.appendChild(frame);
	const doc = frame.contentDocument!;
	const win = frame.contentWindow!;
	doc.open();
	doc.write("<!DOCTYPE html><html><head><meta charset='utf-8'></head><body></body></html>");
	doc.close();
	doc.body.className = snap.bodyClass;
	doc.body.setAttribute("style", snap.bodyStyle);
	doc.body.style.setProperty("--font-text-size", fontSize + "px");
	const root = doc.importNode(snap.root, true);
	doc.body.appendChild(root);
	let css = await collectCss(app, doc, useTheme);
	css = await inlineUrls(css, document.baseURI);
	css += BASE_CSS;
	if (isFinite(maxMediaH)) css += `.note-exporter-doc img, .note-exporter-doc svg { max-height: ${Math.floor(maxMediaH)}px; }\n`;
	const st = doc.createElement("style");
	st.textContent = css;
	doc.head.appendChild(st);
	await nextFrame();
	await withTimeout(Promise.all(Array.from(doc.images).map((i) => i.decode().catch(() => {}))), 15000, "Images").catch(() => {});
	// Touch layout first, so that the frame starts loading its fonts before we wait for them.
	void root.offsetHeight;
	if (doc.fonts) await withTimeout(doc.fonts.ready, 8000, "Fonts").catch(() => {});
	fitWide(root, width);
	frame.style.height = Math.ceil(root.getBoundingClientRect().height + 50) + "px";
	await nextFrame();
	return { frame, doc, win, root, css, width, destroy: () => frame.remove() };
}

/** Shrinks equations and tables that are wider than the page, which would otherwise be cut off. */
function fitWide(root: HTMLElement, width: number) {
	const right = root.getBoundingClientRect().left + width;
	root.querySelectorAll<HTMLElement>("mjx-container, table").forEach((e) => {
		const isMath = e.tagName.toLowerCase() === "mjx-container";
		for (let i = 0; i < 4; i++) {
			const inner = (isMath && (e.querySelector("mjx-math") as HTMLElement)) || e;
			const box = e.parentElement!.getBoundingClientRect();
			const avail = Math.min(right, box.right) - box.left;
			const w = Math.max(inner.getBoundingClientRect().width, isMath ? inner.scrollWidth : e.scrollWidth);
			if (avail <= 20 || w <= avail + 1) break;
			const fs = parseFloat(getComputedStyle(e).fontSize);
			e.style.fontSize = Math.max(4, fs * (avail / w) * 0.985) + "px";
		}
	});
}

/** The pages of a notebook below each other. On paper, each one starts a new sheet. */
const BOOK_CSS = `
.note-exporter-doc.is-book { max-width: none !important; display: flex; flex-direction: column; align-items: center; gap: 24px; }
.note-exporter-page { box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25), 0 8px 24px -8px rgba(0, 0, 0, 0.35); }
@media print {
	.note-exporter-doc.is-book { display: block; }
	.note-exporter-page { box-shadow: none; margin: 0 auto; break-inside: avoid; break-after: page; }
}`;

export function standaloneHtml(p: PageDoc, title: string, author: string): string {
	const body = p.doc.body, book = p.root.classList.contains("is-book");
	const style = (body.getAttribute("style") || "").replace(/"/g, "&quot;");
	return `<!DOCTYPE html>
<html lang="${escapeHtml(document.documentElement.lang || "en")}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="${book ? `width=${Math.ceil(p.width) + 32}` : "width=device-width, initial-scale=1"}">
<title>${escapeHtml(title)}</title>${author ? `\n<meta name="author" content="${escapeHtml(author)}">` : ""}
<style>
${p.css.replace(/<\/style/gi, "<\\/style")}
.note-exporter-doc { max-width: 820px !important; margin: 0 auto !important; padding: 24px 20px !important; box-sizing: border-box; }
.note-exporter-doc:not(.is-book) img, .note-exporter-doc:not(.is-book) svg { max-height: none; }
${book ? BOOK_CSS : ""}
@media print {
	@page { margin: 16mm; }
	.note-exporter-doc { padding: 0 !important; max-width: none !important; }
	body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
	h1, h2, h3, h4, h5, h6 { break-after: avoid; }
	img, svg, tr, mjx-container, .callout-title { break-inside: avoid; }
}
</style>
</head>
<body class="${escapeHtml(body.className)}" style="${style}">
${p.root.outerHTML}
</body>
</html>
`;
}
