import { PageDoc } from "./page";
import { LinkItem, OutlineItem, TextItem } from "./pdf";

interface Atom { top: number; bottom: number }
export interface Layout { slices: { y0: number; y1: number }[]; text: TextItem[]; links: { x: number; y: number; w: number; h: number; url?: string; destY?: number }[]; headings: { title: string; level: number; y: number }[]; height: number }

const SOLID = "img, svg, canvas, mjx-container, tr, .callout-title, hr, input, .note-exporter-missing";

/** Measures the note and picks page breaks that don't cut through a line, table row, equation or picture. */
export function layoutPages(p: PageDoc, pageH: number, withText: boolean): Layout {
	const { doc, win, root } = p;
	const o = root.getBoundingClientRect();
	const atoms: Atom[] = [];
	const text: TextItem[] = [];
	const add = (r: DOMRect, extra = 0) => { if (r.width > 0 && r.height > 0) atoms.push({ top: r.top - o.top - extra, bottom: r.bottom - o.top + extra }); };

	root.querySelectorAll(SOLID).forEach((e) => {
		if (e.tagName.toLowerCase() === "mjx-container") {
			const m = (e.querySelector("mjx-math") || e).getBoundingClientRect();
			add(m, 2);
			const tex = e.getAttribute("data-tex");
			if (withText && tex && m.width > 0) text.push({ text: tex.replace(/\s+/g, " ").trim() + " ", x: m.left - o.left, y: m.top - o.top, w: m.width, h: m.height });
		} else add(e.getBoundingClientRect(), 1);
	});

	const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	const range = doc.createRange();
	let node: Node | null;
	while ((node = walker.nextNode())) {
		const s = node.nodeValue || "";
		const par = node.parentElement;
		if (!s.trim() || !par || par.closest("style, script, title, desc, mjx-container")) continue;
		range.selectNodeContents(node);
		for (const r of Array.from(range.getClientRects())) add(r, 1);
		if (!withText || win.getComputedStyle(par).visibility === "hidden") continue;
		const re = /\S+/g;
		let m: RegExpExecArray | null;
		while ((m = re.exec(s))) {
			let a = m.index;
			const end = a + m[0].length;
			// A long word can wrap; split it where the line changes.
			while (a < end) {
				range.setStart(node, a);
				range.setEnd(node, end);
				let b = end;
				if (range.getClientRects().length > 1) {
					b = a + 1;
					range.setEnd(node, b);
					const y = range.getBoundingClientRect().top;
					while (b < end) {
						range.setStart(node, b);
						range.setEnd(node, b + 1);
						if (Math.abs(range.getBoundingClientRect().top - y) > 3) break;
						b++;
					}
					range.setStart(node, a);
					range.setEnd(node, b);
				}
				const r = range.getBoundingClientRect();
				const space = b === end && /\s/.test(s[end] || (node.nextSibling ? "" : " "));
				if (r.width > 0) text.push({ text: s.slice(a, b) + (space ? " " : ""), x: r.left - o.left, y: r.top - o.top, w: r.width * (space ? (b - a + 1) / (b - a) : 1), h: r.height });
				a = b;
			}
		}
	}

	const heads = Array.from(root.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")).filter((h) => (h.textContent || "").trim() && h.getBoundingClientRect().height > 0);
	const headings = heads.map((h) => ({ title: (h.textContent || "").replace(/\s+/g, " ").trim(), level: +h.tagName[1], y: h.getBoundingClientRect().top - o.top }));
	atoms.sort((a, b) => a.top - b.top);
	// Keep a heading together with the first line that follows it.
	for (const h of heads) {
		const r = h.getBoundingClientRect();
		const top = r.top - o.top, bottom = r.bottom - o.top;
		const next = atoms.find((a) => a.top >= bottom - 2);
		if (next && next.bottom - top < pageH * 0.6) atoms.push({ top: top - 1, bottom: next.bottom });
	}

	// Keep the padding of boxes with their first and last line, so no empty strip of colour is left behind.
	const lines = atoms.slice().sort((a, b) => a.top - b.top);
	root.querySelectorAll("pre, blockquote, .callout, .markdown-embed, details").forEach((e) => {
		const r = e.getBoundingClientRect(), top = r.top - o.top, bottom = r.bottom - o.top;
		const inside = lines.filter((a) => a.top >= top - 1 && a.bottom <= bottom + 1);
		if (!inside.length || r.height === 0) return;
		const last = inside.reduce((m, a) => (a.bottom > m.bottom ? a : m));
		atoms.push({ top, bottom: inside[0].bottom }, { top: last.top, bottom });
	});

	const forced: number[] = [];
	root.querySelectorAll<HTMLElement>("*").forEach((e) => {
		const cs = win.getComputedStyle(e) as CSSStyleDeclaration & { pageBreakAfter: string; pageBreakBefore: string };
		const r = () => e.getBoundingClientRect();
		const is = (v: string) => v === "always" || v === "page" || v === "left" || v === "right";
		if (is(cs.breakAfter) || is(cs.pageBreakAfter) || e.classList.contains("page-break")) forced.push(r().bottom - o.top);
		if (is(cs.breakBefore) || is(cs.pageBreakBefore)) forced.push(r().top - o.top);
	});
	forced.sort((a, b) => a - b);

	const contentBottom = atoms.reduce((m, a) => Math.max(m, a.bottom), 0);
	const height = Math.max(1, Math.ceil(Math.max(contentBottom, Math.min(o.height, contentBottom + 24))));
	const slices: { y0: number; y1: number }[] = [];
	let y = 0;
	while (y < height - 1) {
		let cut = Math.min(y + pageH, height);
		const f = forced.find((v) => v > y + 2 && v <= cut);
		if (f !== undefined) cut = f;
		else if (cut < height) {
			let best = cut;
			for (let again = true; again;) {
				again = false;
				for (const a of atoms) if (a.top < best - 0.5 && a.bottom > best + 0.5 && a.bottom - a.top <= pageH) { best = a.top; again = true; }
			}
			// If nothing sensible fits, cut straight through rather than leave a mostly empty page.
			if (best > y + 20) cut = best;
		}
		cut = Math.max(cut, y + 1);
		slices.push({ y0: y, y1: cut });
		y = cut;
	}

	const links: Layout["links"] = [];
	const norm = (s: string) => s.replace(/[\s#|^:%\\]+/g, " ").trim().toLowerCase();
	root.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((a) => {
		const href = a.getAttribute("data-href") || a.getAttribute("href") || "";
		let t: { url?: string; destY?: number } | null = null;
		if (/^(https?|mailto|tel):/i.test(href)) t = { url: href };
		else if (href.startsWith("#")) {
			let id = href.slice(1);
			try { id = decodeURIComponent(id); } catch { /* as is */ }
			const last = norm(id.split("#").pop() || "");
			const h = headings.find((x) => norm(x.title) === last);
			const target = h ? h.y : (() => { const e = doc.getElementById(id); return e ? e.getBoundingClientRect().top - o.top : undefined; })();
			if (target !== undefined) t = { destY: target };
		}
		if (t) for (const r of Array.from(a.getClientRects())) if (r.width > 0) links.push({ x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height, ...t });
	});
	return { slices, text, links, headings, height };
}

/** Builds the part of the note that is visible in one slice, ready to be drawn. */
export function sliceElement(p: PageDoc, y0: number, y1: number): { el: HTMLElement; done: () => void } {
	const { doc, root } = p;
	const o = root.getBoundingClientRect();
	const kids = Array.from(root.children) as HTMLElement[];
	const boxes = kids.map((k) => k.getBoundingClientRect());
	// Overflowing content (SVG labels, tall formulas) may reach outside its block, so take a neighbour each side.
	let first = kids.length, last = -1;
	boxes.forEach((b, i) => { if (b.bottom - o.top > y0 - 1 && b.top - o.top < y1 + 1) { first = Math.min(first, i); last = Math.max(last, i); } });
	const box = doc.createElement("div");
	box.style.cssText = `position:relative;overflow:hidden;width:${p.width}px;height:${y1 - y0}px`;
	const inner = doc.createElement("div");
	inner.className = root.className;
	inner.style.cssText = `position:absolute !important;left:0;top:0;width:${p.width}px !important`;
	box.appendChild(inner);
	if (last >= 0) {
		first = Math.max(0, first - 1);
		last = Math.min(kids.length - 1, last + 1);
		for (let i = first; i <= last; i++) inner.appendChild(kids[i].cloneNode(true));
		doc.body.appendChild(box);
		const at = inner.children[0].getBoundingClientRect().top - box.getBoundingClientRect().top;
		inner.style.top = boxes[first].top - o.top - y0 - at + "px";
	} else doc.body.appendChild(box);
	return { el: box, done: () => box.remove() };
}

export function pageOf(l: Layout, y: number): number {
	const i = l.slices.findIndex((s) => y < s.y1 - 0.5);
	return i < 0 ? l.slices.length - 1 : i;
}

export function onPage(l: Layout, i: number, dx: number, dy: number): { text: TextItem[]; links: LinkItem[] } {
	const { y0, y1 } = l.slices[i];
	const inside = (r: { y: number; h: number }) => r.y + r.h / 2 >= y0 && r.y + r.h / 2 < y1;
	return {
		text: l.text.filter(inside).map((t) => ({ ...t, x: t.x + dx, y: t.y - y0 + dy })),
		links: l.links.filter(inside).map((k) => {
			const r = { x: k.x + dx, y: k.y - y0 + dy, w: k.w, h: k.h };
			if (k.url) return { ...r, url: k.url };
			const pg = pageOf(l, k.destY!);
			return { ...r, dest: { page: pg, y: k.destY! - l.slices[pg].y0 + dy } };
		}),
	};
}

export const outlineOf = (l: Layout, dy: number): OutlineItem[] => l.headings.map((h) => {
	const page = pageOf(l, h.y);
	return { title: h.title, level: h.level, page, y: h.y - l.slices[page].y0 + dy };
});
