import { FONT_LENGTH, FONT_Z, CIDMAP_Z } from "./glyphless";
import { base64ToBytes } from "./util";

/** All coordinates are CSS px from the top-left of the page. */
export interface TextItem { text: string; x: number; y: number; w: number; h: number }
export interface LinkItem { x: number; y: number; w: number; h: number; url?: string; dest?: { page: number; y: number } }
export interface OutlineItem { title: string; level: number; page: number; y: number }
export interface PdfPage {
	jpeg: Uint8Array; pxW: number; pxH: number; text: TextItem[]; links: LinkItem[];
	/** In CSS px, if it isn't as large as the others. */
	size?: { w: number; h: number };
}

const K = 72 / 96;
const n = (v: number) => (Math.round(v * 100) / 100).toString();

function hex16(s: string): string {
	let o = "";
	for (let i = 0; i < s.length; i++) o += s.charCodeAt(i).toString(16).padStart(4, "0");
	return `<${o.toUpperCase()}>`;
}
const utf16 = (s: string) => "<FEFF" + hex16(s).slice(1);
function uri(u: string): string {
	let safe = u;
	try { safe = new URL(u).href; } catch { /* keep as written */ }
	return "(" + safe.replace(/[^\x20-\x7e]/g, (c) => encodeURIComponent(c)).replace(/[\\()]/g, "\\$&") + ")";
}

/**
 * A small PDF writer. Each page is an image of the rendered note, with an invisible
 * text layer above it so text can be searched, selected and copied.
 */
export class PdfWriter {
	private chunks: Uint8Array[] = [];
	private size = 0;
	private offsets: number[] = [];
	private enc = new TextEncoder();
	private pageIds: number[] = [];
	private pageLinks: { ids: number; links: LinkItem[]; h: number }[] = [];
	private fontId: number;
	private pagesId: number;

	/** Page size in CSS px. */
	constructor(private w: number, private h: number) {
		this.raw("%PDF-1.5\n");
		this.raw(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
		this.pagesId = this.reserve();
		this.fontId = this.reserve();
		this.writeFont();
	}

	private raw(d: string | Uint8Array) {
		const b = typeof d === "string" ? this.enc.encode(d) : d;
		this.chunks.push(b);
		this.size += b.length;
	}
	private reserve(): number { this.offsets.push(-1); return this.offsets.length; }
	private obj(id: number, body: string, stream?: Uint8Array) {
		this.offsets[id - 1] = this.size;
		this.raw(`${id} 0 obj\n${body}\n`);
		if (stream) { this.raw("stream\n"); this.raw(stream); this.raw("\nendstream\n"); }
		this.raw("endobj\n");
	}
	private add(body: string, stream?: Uint8Array): number {
		const id = this.reserve();
		this.obj(id, body, stream);
		return id;
	}

	private writeFont() {
		const font = base64ToBytes(FONT_Z), map = base64ToBytes(CIDMAP_Z);
		const file = this.add(`<< /Length ${font.length} /Length1 ${FONT_LENGTH} /Filter /FlateDecode >>`, font);
		const cid = this.add(`<< /Length ${map.length} /Filter /FlateDecode >>`, map);
		const cmap = this.enc.encode(
			"/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n" +
			"/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n" +
			"/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n" +
			"1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n" +
			"1 beginbfrange\n<0000> <FFFF> <0000>\nendbfrange\n" +
			"endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n");
		const uni = this.add(`<< /Length ${cmap.length} >>`, cmap);
		const desc = this.add(`<< /Type /FontDescriptor /FontName /Glyphless /Flags 4 /FontBBox [0 -200 500 800] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 /FontFile2 ${file} 0 R >>`);
		const df = this.add(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Glyphless /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${desc} 0 R /DW 500 /CIDToGIDMap ${cid} 0 R >>`);
		this.obj(this.fontId, `<< /Type /Font /Subtype /Type0 /BaseFont /Glyphless /Encoding /Identity-H /DescendantFonts [${df} 0 R] /ToUnicode ${uni} 0 R >>`);
	}

	addPage(p: PdfPage) {
		const img = this.add(`<< /Type /XObject /Subtype /Image /Width ${p.pxW} /Height ${p.pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>`, p.jpeg);
		const W = (p.size?.w ?? this.w) * K, H = (p.size?.h ?? this.h) * K;
		let c = `q ${n(W)} 0 0 ${n(H)} 0 0 cm /I Do Q\n`;
		if (p.text.length) {
			c += "BT 3 Tr\n";
			for (const t of p.text) {
				if (!t.text || t.w <= 0 || t.h <= 0) continue;
				const fs = Math.max(1, t.h * K * 0.85);
				const tz = (t.w * K) / (t.text.length * 0.5 * fs) * 100;
				c += `/F ${n(fs)} Tf ${n(tz)} Tz 1 0 0 1 ${n(t.x * K)} ${n(H - (t.y + t.h * 0.8) * K)} Tm ${hex16(t.text)} Tj\n`;
			}
			c += "ET\n";
		}
		const cs = this.enc.encode(c);
		const content = this.add(`<< /Length ${cs.length} >>`, cs);
		const page = this.reserve();
		const annots = this.reserve();
		this.pageIds.push(page);
		this.pageLinks.push({ ids: annots, links: p.links, h: p.size?.h ?? this.h });
		this.obj(page, `<< /Type /Page /Parent ${this.pagesId} 0 R /MediaBox [0 0 ${n(W)} ${n(H)}] /Resources << /XObject << /I ${img} 0 R >> /Font << /F ${this.fontId} 0 R >> >> /Contents ${content} 0 R /Annots ${annots} 0 R >>`);
	}

	private dest(page: number, y: number): string {
		const id = this.pageIds[Math.max(0, Math.min(page, this.pageIds.length - 1))];
		return `[${id} 0 R /XYZ 0 ${n(((this.pageLinks[page]?.h ?? this.h) - Math.max(0, y - 8)) * K)} null]`;
	}

	private writeOutline(items: OutlineItem[]): number {
		if (!items.length) return 0;
		interface Node { id: number; item?: OutlineItem; kids: Node[]; parent?: Node; level: number }
		const root: Node = { id: this.reserve(), kids: [], level: 0 };
		let cur = root;
		for (const item of items) {
			while (cur.level >= item.level && cur.parent) cur = cur.parent;
			const node: Node = { id: this.reserve(), item, kids: [], parent: cur, level: item.level };
			cur.kids.push(node);
			cur = node;
		}
		const count = (x: Node): number => x.kids.reduce((a, k) => a + 1 + count(k), 0);
		const kidRefs = (x: Node) => x.kids.length ? ` /First ${x.kids[0].id} 0 R /Last ${x.kids[x.kids.length - 1].id} 0 R /Count ${count(x)}` : "";
		const walk = (x: Node) => x.kids.forEach((k, i) => {
			const it = k.item!;
			this.obj(k.id, `<< /Title ${utf16(it.title)} /Parent ${x.id} 0 R /Dest ${this.dest(it.page, it.y)}` +
				(i ? ` /Prev ${x.kids[i - 1].id} 0 R` : "") + (i < x.kids.length - 1 ? ` /Next ${x.kids[i + 1].id} 0 R` : "") + kidRefs(k) + " >>");
			walk(k);
		});
		this.obj(root.id, `<< /Type /Outlines${kidRefs(root)} >>`);
		walk(root);
		return root.id;
	}

	finish(meta: { title: string; author: string }, outline: OutlineItem[]): Blob {
		for (const { ids, links, h } of this.pageLinks) {
			const parts = links.map((l) => {
				const r = `[${n(l.x * K)} ${n((h - l.y - l.h) * K)} ${n((l.x + l.w) * K)} ${n((h - l.y) * K)}]`;
				const act = l.url ? `/A << /S /URI /URI ${uri(l.url)} >>` : `/Dest ${this.dest(l.dest!.page, l.dest!.y)}`;
				return `<< /Type /Annot /Subtype /Link /Rect ${r} /Border [0 0 0] ${act} >>`;
			});
			this.obj(ids, `[${parts.join("\n")}]`);
		}
		this.obj(this.pagesId, `<< /Type /Pages /Count ${this.pageIds.length} /Kids [${this.pageIds.map((i) => i + " 0 R").join(" ")}] >>`);
		const ol = this.writeOutline(outline);
		const cat = this.add(`<< /Type /Catalog /Pages ${this.pagesId} 0 R${ol ? ` /Outlines ${ol} 0 R /PageMode /UseOutlines` : ""} /ViewerPreferences << /DisplayDocTitle true >> >>`);
		const info = this.add(`<< /Title ${utf16(meta.title)}${meta.author ? ` /Author ${utf16(meta.author)}` : ""} /Producer (Note Exporter for Obsidian) >>`);
		const xref = this.size;
		this.raw(`xref\n0 ${this.offsets.length + 1}\n0000000000 65535 f \n` + this.offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join(""));
		this.raw(`trailer\n<< /Size ${this.offsets.length + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
		return new Blob(this.chunks as BlobPart[], { type: "application/pdf" });
	}
}
