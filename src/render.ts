import { App, Component, MarkdownRenderer, Platform, TFile, loadMathJax, requestUrl } from "obsidian";
import { BookPage, drawBook } from "./defter";
import { hasUnplayedManim, playManim } from "./manim";
import { ExportSettings, qualityOf } from "./settings";
import { Progress, bufToBase64, mimeFor, nextFrame, sleep, withTimeout, escapeHtml } from "./util";

export interface Snapshot {
	/** The rendered note: images inlined, controls removed, nothing left that needs the app. */
	root: HTMLElement;
	bodyClass: string;
	bodyStyle: string;
	warnings: string[];
}

/** Removes the YAML properties block from the note source. */
export function cleanSource(md: string): string {
	return md.replace(/^\uFEFF/, "").replace(/^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/, "");
}

export function titleNeeded(md: string, title: string): boolean {
	const m = /^\s*#\s+(.+?)\s*#*\s*(?:\r?\n|$)/.exec(md);
	return !(m && m[1].trim().toLowerCase() === title.trim().toLowerCase());
}

/** The note without the heading it starts with. */
export const withoutTitle = (md: string) => md.replace(/^\s*#\s+.*(?:\r?\n|$)/, "");

/** Lets us recover TeX source from rendered math, for searching and copying equations in the PDF. */
function captureTex(): () => void {
	const mj = (window as any).MathJax;
	if (!mj || typeof mj.tex2chtml !== "function") return () => {};
	const orig = mj.tex2chtml;
	const wrapped = function (this: unknown, tex: string, ...rest: unknown[]) {
		const el = orig.call(this, tex, ...rest);
		try { el.setAttribute("data-tex", tex); } catch { /* optional */ }
		return el;
	};
	mj.tex2chtml = wrapped;
	return () => { if (mj.tex2chtml === wrapped) mj.tex2chtml = orig; };
}

/** What is still being drawn, as a short label, or "" when nothing is known to be pending. */
function pending(host: HTMLElement): string {
	if (host.querySelector('script[type="text/tikz"]')) return "TikZ diagrams";
	// TikZJax shows an animated SVG while it compiles.
	if (host.querySelector(".block-language-tikz svg animate")) return "TikZ diagrams";
	for (const m of Array.from(host.querySelectorAll(".mermaid"))) if (!m.querySelector("svg") && !m.querySelector(".mermaid-error")) return "Mermaid diagrams";
	for (const i of Array.from(host.querySelectorAll("img"))) if (i.getAttribute("src") && !i.complete) return "images";
	for (const e of Array.from(host.querySelectorAll(".is-loading, .loading-indicator"))) if ((e as HTMLElement).offsetParent) return "embedded content";
	return "";
}

async function settle(host: HTMLElement, maxMs: number, progress: Progress): Promise<string> {
	let last = Date.now();
	// TikZJax swaps each script for a loader. If it sees a script twice (as with embedded notes), the
	// finished drawing goes to a detached loader and the visible one spins forever. Putting the script
	// back once fixes that, and costs nothing because TikZJax caches finished drawings.
	const loaders = new Map<Element, { script: HTMLScriptElement; at: number }>();
	const rescued = new WeakSet<Element>();
	const obs = new MutationObserver((records) => {
		last = Date.now();
		for (const r of records) {
			const script = Array.from(r.removedNodes).find((n) => n instanceof HTMLScriptElement && n.type === "text/tikz") as HTMLScriptElement | undefined;
			const loader = Array.from(r.addedNodes).find((n) => n.nodeName.toLowerCase() === "svg") as Element | undefined;
			if (script && loader) loaders.set(loader, { script, at: Date.now() });
		}
	});
	const rescue = () => loaders.forEach(({ script, at }, loader) => {
		if (!loader.isConnected) { loaders.delete(loader); return; }
		if (rescued.has(script) || Date.now() - at < 1500) return;
		loaders.delete(loader);
		const again = document.createElement("script");
		for (const a of Array.from(script.attributes)) again.setAttribute(a.name, a.value);
		rescued.add(again);
		again.textContent = script.textContent;
		loader.replaceWith(again);
	});
	obs.observe(host, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["src", "d", "class"] });
	const start = Date.now();
	try {
		for (;;) {
			progress.check();
			rescue();
			const p = pending(host);
			const quiet = Date.now() - last;
			if (!p && quiet > 600) return "";
			const waited = Date.now() - start;
			if (waited > maxMs || progress.skippable(waited > 4000)) return p || "content that keeps changing";
			progress.set(p ? `Waiting for ${p}… (${Math.round((Date.now() - start) / 1000)} s)` : "Rendering…");
			await sleep(150);
		}
	} finally { obs.disconnect(); progress.skippable(false); }
}

export function renderNote(app: App, file: TFile, md: string, s: ExportSettings, head: { title: string; author: string }, widthPx: number, progress: Progress): Promise<Snapshot> {
	return render(app, file, s, widthPx, progress, NOTE, async (host, comp) => {
		const own = !head.title || !titleNeeded(md, head.title);
		// A heading with the file name would repeat the title that was chosen instead.
		await MarkdownRenderer.render(app, own || titleNeeded(md, file.basename) ? md : withoutTitle(md), host, file.path, comp);
		const start = host.firstElementChild;
		let above = start && (start.matches("h1") || start.firstElementChild?.matches("h1")) ? start : null;
		if (!own) {
			above = document.createElement("h1");
			above.textContent = head.title;
			host.prepend(above);
		}
		if (head.author) {
			const by = document.createElement("p");
			by.className = "note-exporter-author";
			by.textContent = head.author;
			if (above) above.after(by); else host.prepend(by);
		}
		// Attach only now, in one step: TikZJax loses diagrams that enter the page more than once.
		document.body.appendChild(host);
	});
}

/** The pages of a notebook of Defter below each other, as they look there. */
export async function renderBook(app: App, file: TFile, s: ExportSettings, progress: Progress): Promise<Snapshot & { pages: BookPage[] }> {
	let drawn: BookPage[] = [], pages: BookPage[] = [];
	const snap = await render(app, file, s, 0, progress, "", async (host, comp) => {
		// Pages are measured while they are drawn.
		document.body.appendChild(host);
		drawn = await drawBook(app, file, host, comp, {
			empty: s.bookEmpty, scale: qualityOf(s).scale,
			progress: (done, all) => { progress.check(); progress.set(`Drawing page ${done + 1} of ${all}…`); },
		});
	}, () => { pages = drawn.map(({ title, part, w, h }) => ({ title, part, w, h })); });
	return { ...snap, pages };
}

const NOTE = "markdown-preview-view markdown-rendered";

/** Draws something on the screen, behind the cover, and takes a copy once it is finished. */
async function render(app: App, file: TFile, s: ExportSettings, widthPx: number, progress: Progress, look: string, draw: (host: HTMLElement, comp: Component) => Promise<void>, done?: () => void): Promise<Snapshot> {
	const warnings: string[] = [];
	const comp = new Component();
	comp.load();
	const body = document.body;
	const wasDark = body.classList.contains("theme-dark");
	const wantDark = s.theme === "dark";
	const swap = wasDark !== wantDark;
	const setTheme = (dark: boolean) => { body.classList.toggle("theme-dark", dark); body.classList.toggle("theme-light", !dark); };
	let releaseTex = () => {};
	const host = document.createElement("div");
	host.className = `note-exporter-host ${look}`.trim();
	if (widthPx) host.style.width = widthPx + "px";
	try {
		await loadMathJax().catch(() => {});
		releaseTex = captureTex();
		// Mermaid and others read the theme while they draw, so switch before rendering.
		if (swap) setTheme(wantDark);
		progress.set("Rendering…");
		await draw(host, comp);
		await nextFrame();
		const left = await settle(host, s.waitSeconds * 1000, progress);
		if (left && left !== "TikZ diagrams") warnings.push(`Stopped waiting for ${left}. Some content may be missing.`);
		if (s.runManim) {
			// Word pages are always white, whatever the theme.
			const word = s.format === "docx", ink = word ? null : getComputedStyle(host).color.match(/^rgba?\((\d+), (\d+), (\d+)/);
			const look = !s.manimPage ? null : { ink: wantDark && !word ? null : ink ? ink.slice(1).map(Number) : [0, 0, 0] };
			warnings.push(...await playManim(host, s.waitSeconds * 1000, look, progress));
		}
		else if (hasUnplayedManim(host)) warnings.push("Manim scenes were not drawn. To export their last picture, turn on “Run Manim scenes” in the Note Exporter settings.");
		if (document.fonts) await withTimeout(document.fonts.ready, 5000, "Fonts").catch(() => {});
		progress.set("Collecting images…");
		if (!s.includeFootnotes) host.querySelectorAll(".footnote-ref, .footnotes").forEach((e) => e.remove());
		const drawn = s.format === "pdf" || s.format === "png";
		const maxImage = drawn && !Platform.isMobile ? Math.max(2000, Math.round(widthPx * qualityOf(s).scale)) : 2000;
		done?.();
		const root = await snapshot(app, file, host, look, warnings, progress, maxImage);
		return {
			root, warnings,
			bodyClass: body.className.split(/\s+/).filter((c) => !/^(is-(mobile|phone|tablet|ios|android|focused|fullscreen|hidden-frameless|frameless|maximized|translucent)|mod-(macos|windows|linux)|show-.*|emulate-mobile)$/.test(c)).join(" "),
			bodyStyle: body.getAttribute("style") || "",
		};
	} finally {
		releaseTex();
		if (swap) setTheme(wasDark);
		host.remove();
		comp.unload();
	}
}

const REMOVE = [
	"script", "noscript", "link[rel=stylesheet]", ".copy-code-button", ".edit-block-button", ".code-block-flair", ".heading-collapse-indicator",
	".collapse-indicator", ".list-collapse-indicator", ".markdown-embed-link", ".callout-fold", ".mod-frontmatter:not(.markdown-preview-view)", "pre.frontmatter", ".metadata-container",
	"mjx-assistive-mml", ".note-exporter-skip",
].join(",");

async function snapshot(app: App, file: TFile, host: HTMLElement, look: string, warnings: string[], progress: Progress, maxImage: number): Promise<HTMLElement> {
	const root = host.cloneNode(true) as HTMLElement;
	root.className = `note-exporter-doc ${look || "is-book"}`;
	root.removeAttribute("style");

	// Cloning loses canvas pixels and the live state of form fields.
	const live = <T extends Element>(q: string) => Array.from(host.querySelectorAll<T>(q));
	const copy = <T extends Element>(q: string) => Array.from(root.querySelectorAll<T>(q));
	const canv = live<HTMLCanvasElement>("canvas");
	copy<HTMLCanvasElement>("canvas").forEach((c, i) => {
		const img = document.createElement("img");
		try {
			img.src = canv[i].toDataURL("image/png");
			img.style.cssText = `width:${canv[i].clientWidth || canv[i].width}px;max-width:100%;height:auto`;
		} catch { warnings.push("A canvas drawing could not be read."); }
		c.replaceWith(img);
	});
	const inputs = live<HTMLInputElement>("input");
	copy<HTMLInputElement>("input").forEach((c, i) => {
		if (inputs[i].type === "checkbox" || inputs[i].type === "radio") c.toggleAttribute("checked", inputs[i].checked);
		else c.setAttribute("value", inputs[i].value);
	});

	// In the app, a tap on an answer of Napkin Math copies it.
	root.querySelectorAll(".napkin-answer").forEach((a) => ["role", "aria-label"].forEach((n) => a.removeAttribute(n)));

	let stuck = 0;
	root.querySelectorAll('.block-language-tikz svg animate, script[type="text/tikz"]').forEach((a) => {
		(a.closest("svg") || a).replaceWith(errorNote("This TikZ diagram was not drawn. Check it for errors."));
		stuck++;
	});
	if (stuck) warnings.push(`${stuck} TikZ diagram${stuck > 1 ? "s were" : " was"} not drawn. Check for errors in the diagram. If other diagrams are stuck too, restart Obsidian, because one broken diagram can block TikZJax.`);

	root.querySelectorAll(REMOVE).forEach((e) => e.remove());
	root.querySelectorAll("details").forEach((d) => d.setAttribute("open", ""));
	root.querySelectorAll(".is-collapsed").forEach((c) => c.classList.remove("is-collapsed"));
	root.querySelectorAll<HTMLElement>(".callout-content").forEach((c) => c.style.removeProperty("display"));
	root.querySelectorAll("iframe, video, audio, object, embed, webview").forEach((e) => {
		const src = e.getAttribute("src") || e.getAttribute("data") || "";
		const p = document.createElement("p");
		if (/^https?:/i.test(src)) p.innerHTML = `<a class="external-link" href="${escapeHtml(src)}">${escapeHtml(src)}</a>`;
		else { p.textContent = "[Embedded media]"; warnings.push("Audio, video and embedded pages can't be exported, so a placeholder was used."); }
		e.replaceWith(p);
	});
	// Event handlers from raw HTML must not travel with an exported file.
	root.querySelectorAll("*").forEach((e) => {
		for (const a of Array.from(e.attributes)) if (/^on/i.test(a.name) || (/^(href|src|xlink:href)$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) e.removeAttribute(a.name);
	});

	const byUrl = new Map<string, TFile>();
	for (const f of app.vault.getFiles()) if (mimeFor(f.path)) byUrl.set(app.vault.getResourcePath(f).split("?")[0], f);
	const cache = new Map<string, Promise<string>>();
	const load = (src: string) => {
		let p = cache.get(src);
		if (!p) cache.set(src, (p = inlineImage(app, file, src, byUrl, maxImage)));
		return p;
	};
	for (const img of Array.from(root.querySelectorAll<HTMLImageElement>("img"))) {
		progress.check();
		const src = img.getAttribute("src") || "";
		img.removeAttribute("srcset");
		img.removeAttribute("loading");
		if (!src || src.startsWith("data:")) continue;
		if (src.includes("invalid.site")) {
			img.replaceWith(errorNote("This TikZ diagram has an error and could not be drawn."));
			warnings.push("A TikZ diagram has an error and could not be drawn.");
			continue;
		}
		try { img.setAttribute("src", await load(src)); }
		catch {
			const name = img.getAttribute("alt") || decodeURIComponentSafe(src.split(/[?#]/)[0].split("/").pop() || "image");
			img.replaceWith(errorNote(`Image not available: ${name}`));
			warnings.push(`Image not available: ${name}`);
		}
	}
	for (const im of Array.from(root.querySelectorAll("svg image"))) {
		const attr = im.hasAttribute("href") ? "href" : "xlink:href";
		const src = im.getAttribute(attr) || "";
		if (!src || src.startsWith("data:")) continue;
		try { im.setAttribute(attr, await load(src)); } catch { im.remove(); warnings.push("An image inside an SVG could not be loaded."); }
	}
	return root;
}

function decodeURIComponentSafe(s: string) { try { return decodeURIComponent(s); } catch { return s; } }

function errorNote(text: string): HTMLElement {
	const e = document.createElement("span");
	e.className = "note-exporter-missing";
	e.textContent = text;
	return e;
}

async function inlineImage(app: App, file: TFile, src: string, byUrl: Map<string, TFile>, maxImage: number): Promise<string> {
	let buf: ArrayBuffer, type = mimeFor(src);
	const local = byUrl.get(src.split("?")[0]) || (/^[a-z][a-z0-9+.-]*:/i.test(src) ? null : app.metadataCache.getFirstLinkpathDest(decodeURIComponentSafe(src), file.path));
	if (local) { buf = await app.vault.readBinary(local); type = mimeFor(local.path); }
	else if (/^https?:/i.test(src) && !/^https?:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(src)) {
		const r = await withTimeout(requestUrl({ url: src }), 20000, "Image download");
		buf = r.arrayBuffer;
		type = (r.headers["content-type"] || r.headers["Content-Type"] || type).split(";")[0].trim();
	} else {
		const r = await fetch(src);
		if (!r.ok) throw new Error("HTTP " + r.status);
		const b = await r.blob();
		buf = await b.arrayBuffer();
		type = b.type || type;
	}
	if (!type.startsWith("image/")) {
		if (/^\s*(<\?xml|<svg)/.test(new TextDecoder().decode(buf.slice(0, 200)))) type = "image/svg+xml";
		else throw new Error("Not an image");
	}
	const url = `data:${type};base64,${bufToBase64(buf)}`;
	return type === "image/svg+xml" ? url : shrink(url, buf.byteLength, maxImage);
}

/** Camera photos can use up all the memory on an iPad, so cap them at a size that still prints sharply. */
async function shrink(url: string, bytes: number, max: number): Promise<string> {
	const img = new Image();
	img.src = url;
	await withTimeout(img.decode(), 20000, "Image decoding");
	const big = Math.max(img.naturalWidth, img.naturalHeight);
	const known = /^data:image\/(png|jpeg|gif|webp);/.test(url);
	if (known && (big <= max || bytes < 400000)) return url;
	const k = Math.min(1, max / big);
	const c = document.createElement("canvas");
	c.width = Math.max(1, Math.round(img.naturalWidth * k));
	c.height = Math.max(1, Math.round(img.naturalHeight * k));
	c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
	const out = /^data:image\/(jpeg|heic|heif)/.test(url) ? c.toDataURL("image/jpeg", 0.9) : c.toDataURL("image/png");
	c.width = c.height = 0;
	return out;
}
