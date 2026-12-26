import { PageDoc } from "./page";
import { rasterizeElement } from "./raster";
import { Progress, dataUrlToBytes, stripControl } from "./util";
import { ZipEntry, makeZip } from "./zip";

const x = (s: string) => stripControl(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const EMU = 9525;
interface Fmt { b?: boolean; i?: boolean; s?: boolean; u?: boolean; code?: boolean; mark?: boolean; sub?: boolean; sup?: boolean; link?: boolean; color?: string }
interface Ctx { list?: { level: number; num: number }; quote?: number; shade?: string }

const BLOCK = new Set("address article aside blockquote center details div dl dd dt figure figcaption footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section summary table ul".split(" "));
const PICTURE = "img, svg, mjx-container, canvas";

class DocxBuilder {
	files: ZipEntry[] = [];
	rels: string[] = [];
	nums: boolean[] = [];
	id = 0;
	pics = 0;
	skipped = 0;
	total: number;
	/** Set when the current paragraph has an answer that belongs on the right-hand side. */
	tabbed = false;
	constructor(private p: PageDoc, private progress: Progress, private widthPx: number) {
		this.total = p.root.querySelectorAll(PICTURE).length;
	}
	rel(type: string, target: string, external = false): string {
		const id = `rId${this.rels.length + 10}`;
		this.rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${x(target)}"${external ? ' TargetMode="External"' : ""}/>`);
		return id;
	}
	run(text: string, f: Fmt): string {
		if (!text) return "";
		const pr = (f.link ? '<w:rStyle w:val="Hyperlink"/>' : "") + (f.code ? '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>' : "") +
			(f.b ? "<w:b/>" : "") + (f.i ? "<w:i/>" : "") + (f.s ? "<w:strike/>" : "") + (f.color ? `<w:color w:val="${f.color}"/>` : "") + (f.mark ? '<w:highlight w:val="yellow"/>' : "") + (f.u ? '<w:u w:val="single"/>' : "") +
			(f.code ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : "") + (f.sub ? '<w:vertAlign w:val="subscript"/>' : f.sup ? '<w:vertAlign w:val="superscript"/>' : "");
		const body = text.split("\n").map((l) => l.split("\t").map((t) => (t ? `<w:t xml:space="preserve">${x(t)}</w:t>` : "")).join("<w:tab/>")).join("<w:br/>");
		return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ""}${body}</w:r>`;
	}
	async picture(e: Element): Promise<string> {
		this.progress.check();
		this.progress.set(`Drawing equations and pictures… ${++this.pics} of ${this.total}`);
		const r = (e.querySelector("mjx-math") || e).getBoundingClientRect();
		let w = r.width, h = r.height, bytes: Uint8Array | null = null, ext = "png";
		const src = e.getAttribute("src") || "";
		const m = /^data:image\/(png|jpeg|gif)[;,]/.exec(src);
		if (e.tagName.toLowerCase() === "img" && m && w > 0 && h > 0) { bytes = dataUrlToBytes(src); ext = m[1] === "jpeg" ? "jpg" : m[1]; }
		else {
			const o = await rasterizeElement(this.p, e, 3);
			if (o) { bytes = o.png; w = o.w; h = o.h; }
		}
		if (!bytes) { this.skipped++; return ""; }
		const k = Math.min(1, this.widthPx / w);
		const n = ++this.id, name = `image${n}.${ext}`;
		this.files.push({ name: "word/media/" + name, data: bytes });
		const rid = this.rel("image", "media/" + name);
		const cx = Math.round(w * k * EMU), cy = Math.round(h * k * EMU);
		const alt = x(e.getAttribute("data-tex") || e.getAttribute("alt") || "");
		// Inline equations hang below the text baseline by the depth of the formula.
		let pos = "";
		if (e.tagName.toLowerCase() === "mjx-container" && !e.hasAttribute("display")) {
			const probe = this.p.doc.createElement("span");
			probe.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
			e.parentElement!.insertBefore(probe, e);
			const depth = r.bottom + 2 - probe.getBoundingClientRect().bottom;
			probe.remove();
			if (depth > 0.5 && depth < h) pos = `<w:rPr><w:position w:val="${-Math.round(depth * 1.5)}"/></w:rPr>`;
		}
		return `<w:r>${pos}<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="${name}" descr="${alt}"/>` +
			`<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
	}
	async inline(node: Node, f: Fmt, pre = false): Promise<string> {
		if (node.nodeType === 3) {
			const t = node.nodeValue || "";
			return this.run(pre ? t : t.replace(/[ \t\r\n]+/g, " "), f);
		}
		if (node.nodeType !== 1) return "";
		const e = node as HTMLElement, tag = e.tagName.toLowerCase();
		if (tag === "style" || tag === "script") return "";
		if (e.classList.contains("footnote-backref")) return "";
		if (tag === "br") return "<w:r><w:br/></w:r>";
		if (e.matches(PICTURE)) return e.closest(".callout-icon, .callout-title .svg-icon") ? "" : this.picture(e);
		if (tag === "input") return (e as HTMLInputElement).type === "checkbox" ? this.run(e.hasAttribute("checked") ? "☒ " : "☐ ", f) : this.run((e as HTMLInputElement).value, f);
		const g: Fmt = { ...f };
		if (e.classList.contains("napkin-comment")) g.color = "808080";
		if (e.classList.contains("napkin-answer")) {
			this.tabbed = true;
			return "<w:r><w:tab/></w:r>" + this.run((e.textContent || "").trim(), { b: e.classList.contains("is-total"), color: e.classList.contains("is-error") ? "808080" : "6F42C1" });
		}
		if (tag === "b" || tag === "strong") g.b = true;
		if (tag === "i" || tag === "em" || tag === "cite") g.i = true;
		if (tag === "s" || tag === "del" || tag === "strike") g.s = true;
		if (tag === "u" || tag === "ins") g.u = true;
		if (tag === "code" || tag === "kbd" || tag === "tt") g.code = !pre;
		if (tag === "mark") g.mark = true;
		if (tag === "sub") g.sub = true;
		if (tag === "sup") g.sup = true;
		const href = tag === "a" ? e.getAttribute("href") || "" : "";
		const ext = /^(https?|mailto|tel):/i.test(href);
		if (ext) g.link = true;
		let out = "";
		for (const c of Array.from(e.childNodes)) out += await this.inline(c, g, pre);
		return ext && out ? `<w:hyperlink r:id="${this.rel("hyperlink", href, true)}">${out}</w:hyperlink>` : out;
	}
	para(runs: string, ctx: Ctx, style = "", extra = "", spacing = ""): string {
		const tabs = this.tabbed ? `<w:tabs><w:tab w:val="right" w:pos="${Math.round(this.widthPx * 15)}"/></w:tabs>` : "";
		this.tabbed = false;
		const pr = (style ? `<w:pStyle w:val="${style}"/>` : "") + (ctx.list && ctx.list.num ? `<w:numPr><w:ilvl w:val="${Math.min(8, ctx.list.level)}"/><w:numId w:val="${ctx.list.num}"/></w:numPr>` : "") +
			(ctx.quote ? `<w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="BBBBBB"/></w:pBdr>` : "") + (ctx.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${ctx.shade}"/>` : "") + tabs + spacing +
			(ctx.quote || (ctx.list && !ctx.list.num) ? `<w:ind w:left="${(ctx.quote || 0) * 360 + (ctx.list ? (ctx.list.level + 1) * 480 : 0)}"/>` : "") + extra;
		return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ""}${runs}</w:p>`;
	}
	async blocks(parent: Node, ctx: Ctx, f: Fmt = {}): Promise<string> {
		let out = "", buf = "";
		const flush = () => {
			if (buf.replace(/<w:t xml:space="preserve"> *<\/w:t>/g, "").includes("<w:t") || buf.includes("<w:drawing")) {
				out += this.para(buf, ctx);
				if (ctx.list && ctx.list.num) ctx = { ...ctx, list: { ...ctx.list, num: 0 } };
			}
			buf = "";
		};
		for (const c of Array.from(parent.childNodes)) {
			const e = c.nodeType === 1 ? (c as HTMLElement) : null;
			const tag = e ? e.tagName.toLowerCase() : "";
			const block = e && (BLOCK.has(tag) || (!e.matches(PICTURE) && !!e.querySelector("p, div, table, ul, ol, pre, h1, h2, h3, h4, h5, h6, blockquote")));
			if (!e || !block) { buf += await this.inline(c, f); continue; }
			flush();
			out += await this.block(e, tag, ctx, f);
			if (ctx.list && ctx.list.num) ctx = { ...ctx, list: { ...ctx.list, num: 0 } };
		}
		flush();
		return out;
	}
	async block(e: HTMLElement, tag: string, ctx: Ctx, f: Fmt): Promise<string> {
		if (e.classList.contains("page-break")) return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
		if (/^h[1-6]$/.test(tag)) return this.para(await this.kids(e, f), {}, "Heading" + tag[1]);
		if (tag === "hr") return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BBBBBB"/></w:pBdr></w:pPr></w:p>';
		if (tag === "pre") {
			const code = await this.inline(e.querySelector("code") || e, {}, true);
			return this.para(code.replace(/<w:br\/><\/w:r>$/, "</w:r>"), { ...ctx, shade: "F2F2F2" }, "Code");
		}
		if (e.classList.contains("napkin-sheet")) {
			// Lines of a calculation belong together, so only the last one has space below it.
			const lines = Array.from(e.children), shade = e.closest(".napkin-block") ? "F2F2F2" : ctx.shade;
			let out = "";
			for (const [i, row] of lines.entries()) {
				const h = row.classList.contains("is-heading"), c = row.classList.contains("is-comment");
				out += this.para(await this.kids(row, { ...f, b: h || f.b, color: c ? "808080" : f.color }), { ...ctx, shade }, "", "", i < lines.length - 1 ? '<w:spacing w:after="0"/>' : "");
			}
			return out;
		}
		if (tag === "ul" || tag === "ol") {
			this.nums.push(tag === "ol");
			const num = this.nums.length, level = ctx.list ? ctx.list.level + 1 : 0;
			let out = "";
			for (const li of Array.from(e.children)) {
				const task = li.classList.contains("task-list-item");
				out += await this.blocks(li, { ...ctx, list: { level, num: task ? 0 : num } }, f);
			}
			return out;
		}
		if (tag === "blockquote") return this.blocks(e, { ...ctx, quote: (ctx.quote || 0) + 1 }, f);
		if (tag === "table") return this.table(e as HTMLTableElement, f);
		if (e.classList.contains("callout")) {
			const title = e.querySelector(":scope > .callout-title"), content = e.querySelector(":scope > .callout-content");
			const c = { ...ctx, quote: (ctx.quote || 0) + 1, shade: "EEF3FA" };
			return (title ? this.para(await this.kids(title, { ...f, b: true }), c) : "") + (content ? await this.blocks(content, c, f) : "");
		}
		if (tag === "p" && !e.querySelector("p, div, table, ul, ol, pre")) {
			const runs = await this.kids(e, f);
			return /<w:t|<w:drawing/.test(runs) ? this.para(runs, ctx, "", this.align(e)) : "";
		}
		const math = e.querySelector(":scope > mjx-container[display]");
		if (math || e.matches(".mermaid, .block-language-tikz")) return this.para(await this.kids(e, f), ctx, "", '<w:jc w:val="center"/>');
		return this.blocks(e, ctx, f);
	}
	align(e: HTMLElement): string {
		const a = this.p.win.getComputedStyle(e).textAlign;
		return a.includes("center") ? '<w:jc w:val="center"/>' : a.includes("right") || a === "end" ? '<w:jc w:val="right"/>' : "";
	}
	async kids(e: Element, f: Fmt): Promise<string> {
		let o = "";
		for (const c of Array.from(e.childNodes)) o += await this.inline(c, f);
		return o;
	}
	async table(t: HTMLTableElement, f: Fmt): Promise<string> {
		const rows = Array.from(t.rows);
		const cols = Math.max(1, ...rows.map((r) => Array.from(r.cells).reduce((a, c) => a + c.colSpan, 0)));
		const cw = Math.floor((this.widthPx * 15) / cols);
		let out = `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="BBBBBB"/>`).join("")}</w:tblBorders></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${cw}"/>`.repeat(cols)}</w:tblGrid>`;
		const spans: { left: number; width: number }[] = [];
		for (const r of rows) {
			const head = !!r.closest("thead");
			out += "<w:tr>" + (head ? "<w:trPr><w:tblHeader/></w:trPr>" : "");
			let col = 0;
			const carry = () => {
				while (spans[col] && spans[col].left > 0) {
					const s = spans[col];
					s.left--;
					out += `<w:tc><w:tcPr><w:tcW w:w="${cw * s.width}" w:type="dxa"/>${s.width > 1 ? `<w:gridSpan w:val="${s.width}"/>` : ""}<w:vMerge/></w:tcPr><w:p/></w:tc>`;
					col += s.width;
				}
			};
			for (const c of Array.from(r.cells)) {
				carry();
				const hasBlocks = !!c.querySelector("p, div, ul, ol, pre, table");
				const th = head || c.tagName === "TH";
				let inner = hasBlocks ? await this.blocks(c, {}, th ? { ...f, b: true } : f) : this.para(await this.kids(c, th ? { ...f, b: true } : f), {}, "", '<w:spacing w:after="0"/>' + this.align(c));
				if (!inner || /<\/w:tbl>$/.test(inner)) inner += "<w:p/>";
				out += `<w:tc><w:tcPr><w:tcW w:w="${cw * c.colSpan}" w:type="dxa"/>${c.colSpan > 1 ? `<w:gridSpan w:val="${c.colSpan}"/>` : ""}${c.rowSpan > 1 ? '<w:vMerge w:val="restart"/>' : ""}</w:tcPr>${inner}</w:tc>`;
				if (c.rowSpan > 1) spans[col] = { left: c.rowSpan - 1, width: c.colSpan };
				col += c.colSpan;
			}
			carry();
			if (col === 0) out += "<w:tc><w:p/></w:tc>";
			out += "</w:tr>";
		}
		return out + "</w:tbl><w:p/>";
	}
}

export async function makeDocx(p: PageDoc, meta: { title: string; author: string }, page: { w: number; h: number; margin: number }, fontPx: number, progress: Progress): Promise<{ blob: Blob; skipped: number }> {
	const b = new DocxBuilder(p, progress, page.w - page.margin * 2);
	const body = await b.blocks(p.root, {});
	const tw = (px: number) => Math.round(px * 15), sz = Math.round(fontPx * 1.5);
	const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
	const doc = `${H}<w:document ${W} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body}<w:sectPr><w:pgSz w:w="${tw(page.w)}" w:h="${tw(page.h)}"${page.w > page.h ? ' w:orient="landscape"' : ""}/><w:pgMar w:top="${tw(page.margin)}" w:right="${tw(page.margin)}" w:bottom="${tw(page.margin)}" w:left="${tw(page.margin)}" w:header="400" w:footer="400" w:gutter="0"/></w:sectPr></w:body></w:document>`;
	const heads = [2, 1.6, 1.35, 1.2, 1.1, 1].map((k, i) => `<w:style w:type="paragraph" w:styleId="Heading${i + 1}"><w:name w:val="heading ${i + 1}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="${i}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${Math.round(sz * k)}"/></w:rPr></w:style>`).join("");
	const styles = `${H}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri" w:eastAsia="Calibri"/><w:sz w:val="${sz}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${heads}<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/><w:sz w:val="${Math.round(sz * 0.85)}"/></w:rPr></w:style><w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style><w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/></w:style></w:styles>`;
	const lvl = (ord: boolean) => Array.from({ length: 9 }, (_, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${ord ? "decimal" : "bullet"}"/><w:lvlText w:val="${ord ? `%${i + 1}.` : ["•", "◦", "▪"][i % 3]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(i + 1) * 480}" w:hanging="300"/></w:pPr></w:lvl>`).join("");
	const numbering = `${H}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="multilevel"/>${lvl(false)}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="multilevel"/>${lvl(true)}</w:abstractNum>${b.nums.map((o, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${o ? 1 : 0}"/>${o ? Array.from({ length: 9 }, (_, k) => `<w:lvlOverride w:ilvl="${k}"><w:startOverride w:val="1"/></w:lvlOverride>`).join("") : ""}</w:num>`).join("")}</w:numbering>`;
	const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", P = "http://schemas.openxmlformats.org/package/2006";
	return { skipped: b.skipped, blob: makeZip([
		{ name: "[Content_Types].xml", data: `${H}<Types xmlns="${P}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>` },
		{ name: "_rels/.rels", data: `${H}<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="${P}/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
		{ name: "docProps/core.xml", data: `${H}<cp:coreProperties xmlns:cp="${P}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${x(meta.title)}</dc:title>${meta.author ? `<dc:creator>${x(meta.author)}</dc:creator>` : ""}</cp:coreProperties>` },
		{ name: "word/document.xml", data: doc }, { name: "word/styles.xml", data: styles }, { name: "word/numbering.xml", data: numbering },
		{ name: "word/_rels/document.xml.rels", data: `${H}<Relationships xmlns="${P}/relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${R}/numbering" Target="numbering.xml"/>${b.rels.join("")}</Relationships>` },
		...b.files,
	], "application/vnd.openxmlformats-officedocument.wordprocessingml.document") };
}
