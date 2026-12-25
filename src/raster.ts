import { Platform } from "obsidian";
import { PageDoc } from "./page";
import { nextFrame, sleep, stripControl, withTimeout } from "./util";

const XHTML = "http://www.w3.org/1999/xhtml";

/** iPadOS refuses canvases above about 16.7 million pixels. */
export const MAX_PIXELS = Platform.isMobile ? 16_000_000 : 40_000_000;

/**
 * Draws HTML to a canvas through an SVG <foreignObject>.
 * `el` is placed in the same html/body structure as the frame, so the same CSS applies.
 */
export async function rasterize(p: PageDoc, el: Element, w: number, h: number, scale: number, background: string | null): Promise<HTMLCanvasElement> {
	const fragment = new XMLSerializer().serializeToString(el);
	const cls = p.doc.body.className.replace(/[&"<]/g, "");
	const attr = (p.doc.body.getAttribute("style") || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
	const rem = parseFloat(p.win.getComputedStyle(p.doc.documentElement).fontSize) || 16;
	const css = p.css.replace(/]]>/g, "]] >");
	// No viewBox: WebKit ignores SVG scaling for HTML content. Drawing the image larger than its
	// natural size scales correctly in every engine, and stays sharp because SVG is vector.
	const svg = stripControl(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" style="font-size:${rem}px">` +
		`<foreignObject x="0" y="0" width="${w}" height="${h}"><html xmlns="${XHTML}" style="display:block"><style><![CDATA[${css}\nbody{background:transparent !important}]]></style>` +
		`<body class="${cls}" style="display:block;${attr}">${fragment}</body></html></foreignObject></svg>`);
	const img = new Image();
	await withTimeout(new Promise<void>((res, rej) => {
		img.onload = () => res();
		img.onerror = () => rej(new Error("A page could not be drawn. Try turning off 'Use my theme and CSS snippets' in the Note Exporter settings."));
		img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
	}), 60000, "Drawing a page");

	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(w * scale));
	canvas.height = Math.max(1, Math.round(h * scale));
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Not enough memory to draw the page. Try a lower quality.");
	const draw = () => {
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, canvas.width, canvas.height); }
		ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
	};
	draw();
	// WebKit decodes fonts and images inside an SVG only after it is first drawn,
	// so redraw until two results in a row are the same.
	let prev = fingerprint(canvas), same = 0;
	for (let i = 0; i < 12 && same < 2; i++) {
		await (i < 2 ? nextFrame() : sleep(60));
		draw();
		const f = fingerprint(canvas);
		same = f === prev ? same + 1 : 0;
		prev = f;
	}
	return canvas;
}

function fingerprint(c: HTMLCanvasElement): number {
	const s = document.createElement("canvas");
	s.width = 160; s.height = 220;
	const x = s.getContext("2d", { willReadFrequently: true })!;
	x.drawImage(c, 0, 0, 160, 220);
	const d = x.getImageData(0, 0, 160, 220).data;
	let h = 0;
	for (let i = 0; i < d.length; i++) h = (Math.imul(h, 31) + d[i]) | 0;
	return h;
}

export function canvasBytes(c: HTMLCanvasElement, type: string, q?: number): Promise<Uint8Array> {
	return new Promise((res, rej) => c.toBlob((b) => {
		if (!b) return rej(new Error("The page image could not be created. Try a lower quality."));
		b.arrayBuffer().then((a) => res(new Uint8Array(a)), rej);
	}, type, q));
}

export const freeCanvas = (c: HTMLCanvasElement) => { c.width = c.height = 0; };

/** Draws one element (an equation or a diagram) on a transparent background. */
export async function rasterizeElement(p: PageDoc, el: Element, scale: number): Promise<{ png: Uint8Array; w: number; h: number } | null> {
	const inner = el.querySelector("mjx-math") || el;
	const r = inner.getBoundingClientRect();
	if (r.width < 1 || r.height < 1) return null;
	const pad = 2, w = Math.ceil(r.width) + pad * 2, h = Math.ceil(r.height) + pad * 2;
	const wrap = p.doc.createElement("div");
	const cs = p.win.getComputedStyle(el);
	wrap.style.cssText = `position:relative;overflow:hidden;width:${w}px;height:${h}px`;
	const note = p.doc.createElement("div");
	note.className = p.root.className;
	note.style.cssText = `width:${p.width}px !important;font-size:${cs.fontSize};color:${cs.color}`;
	wrap.appendChild(note);
	const holder = p.doc.createElement("div");
	holder.className = el.parentElement?.className || "";
	holder.style.cssText = "position:absolute;left:0;top:0;margin:0;padding:0;width:" + p.width + "px";
	const clone = el.cloneNode(true) as HTMLElement;
	clone.style.margin = "0";
	holder.appendChild(clone);
	note.appendChild(holder);
	p.doc.body.appendChild(wrap);
	const t = (clone.querySelector("mjx-math") || clone).getBoundingClientRect(), o = wrap.getBoundingClientRect();
	holder.style.left = pad - (t.left - o.left) + "px";
	holder.style.top = pad - (t.top - o.top) + "px";
	const k = Math.min(scale, Math.sqrt(MAX_PIXELS / (w * h)));
	try {
		const c = await rasterize(p, wrap, w, h, k, null);
		const png = await canvasBytes(c, "image/png");
		freeCanvas(c);
		return { png, w, h };
	} finally { wrap.remove(); }
}
