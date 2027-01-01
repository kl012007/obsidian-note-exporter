import { App, Modal, Notice, Setting, TFile, normalizePath } from "obsidian";
import type NoteExporterPlugin from "./main";
import { asPages, isBook } from "./defter";
import { ExportResult, exportNote } from "./export";
import { onlineRow, pageRows, qualityRows, templateRows, titleRows } from "./options";
import { BOOK_LOOKS, ExportJob, FORMATS, Format, PDF_WITH } from "./settings";
import { STARTER_NOTE } from "./template";
import { Cancelled, Progress } from "./util";

export class ExportModal extends Modal {
	/** The choices for this export, which start from the defaults. */
	private s: ExportJob;
	constructor(app: App, private plugin: NoteExporterPlugin, private file: TFile) {
		super(app);
		this.s = { ...plugin.settings, format: plugin.settings.preferredFormat || plugin.settings.format };
	}
	onOpen() { this.titleEl.setText(`Export “${this.file.basename}”`); this.draw(); }
	private draw() {
		const el = this.contentEl, s = this.s;
		el.empty();
		const save = () => { if (this.plugin.settings.remember) this.plugin.setDefaults(s); };
		const redraw = () => this.draw();
		const rows = { app: this.app, s, save, redraw, once: true };
		const note = (text: string) => el.createEl("p", { cls: "setting-item-description", text });
		new Setting(el).setName("Format").addDropdown((d) => d.addOptions(FORMATS).setValue(s.format).onChange((v) => { s.format = v as Format; save(); redraw(); }));
		const book = isBook(this.app, this.file), pages = asPages(this.app, this.file, s);
		if (book && (s.format === "pdf" || s.format === "png" || s.format === "html"))
			new Setting(el).setName("Look").addDropdown((d) => d.addOptions(BOOK_LOOKS).setValue(s.bookLook).onChange((v) => { s.bookLook = v as ExportJob["bookLook"]; save(); redraw(); }));
		if (pages) new Setting(el).setName("Empty pages").setDesc("Also export the pages that nothing is on.").addToggle((t) => t.setValue(s.bookEmpty).onChange((v) => { s.bookEmpty = v; save(); }));
		if (s.format === "pdf" && !pages) new Setting(el).setName("Make the PDF with").addDropdown((d) => d.addOptions(PDF_WITH).setValue(s.pdfWith).onChange((v) => { s.pdfWith = v as ExportJob["pdfWith"]; save(); redraw(); }));
		const viaLatex = s.format === "pdf" && s.pdfWith === "latex" && !pages;
		if (!pages) titleRows(el, rows);
		if ((s.format === "pdf" && !pages) || s.format === "docx" || s.format === "tex") pageRows(el, rows);
		if ((s.format === "pdf" && !viaLatex) || s.format === "png" || s.format === "html")
			new Setting(el).setName("Colours").addDropdown((d) => d.addOptions({ light: "Light", dark: "Dark" }).setValue(s.theme).onChange((v) => { s.theme = v as "light" | "dark"; save(); }));
		if ((s.format === "pdf" && !viaLatex) || s.format === "png") qualityRows(el, rows);
		if (pages) note(s.format === "pdf" ? "Each page gets a page of its own, in its real size." : s.format === "png" ? "Each page becomes a picture of its own." : "One file with all pages, which works offline.");
		else if (s.format === "html") note("One file that works offline. Open it in Safari and choose Print to get a PDF with vector text.");
		if (s.format === "docx") note("Text and tables can be edited. Equations and diagrams are added as pictures.");
		if (s.format === "tex" || viaLatex) {
			templateRows(el, rows).addExtraButton((b) => b.setIcon("file-plus").setTooltip("New template").onClick(() => { this.close(); void newTemplate(this.plugin); }));
			if (viaLatex) onlineRow(el, rows);
			else note("Math and TikZ stay as source code. You get a ZIP if there are images or template files to include.");
		}
		new Setting(el.createDiv({ cls: "note-exporter-actions" }))
			.addButton((b) => b.setButtonText("Save as default").setTooltip("Start with this format and these options next time").onClick(() => {
				this.plugin.settings.preferredFormat = s.format;
				this.plugin.setDefaults(s);
				new Notice("Saved. The export window will open with these options.");
			}))
			.addButton((b) => b.setButtonText("Export").setCta().onClick(() => { this.close(); void runExport(this.plugin, this.file, { ...s }); }));
	}
	onClose() { this.contentEl.empty(); }
}

/** Creates an editable copy of the built-in template, selects it and opens it. */
export async function newTemplate(plugin: NoteExporterPlugin): Promise<TFile | null> {
	const { app, settings: s } = plugin;
	try {
		if (!s.templateFolder) s.templateFolder = "LaTeX templates";
		const dir = normalizePath(s.templateFolder);
		if (!(await app.vault.adapter.exists(dir))) await app.vault.createFolder(dir);
		let path = "";
		for (let i = 1; ; i++) {
			path = `${dir}/My template${i > 1 ? " " + i : ""}.md`;
			if (!(await app.vault.adapter.exists(path))) break;
		}
		const f = await app.vault.create(path, STARTER_NOTE);
		s.texTemplate = f.path;
		await plugin.saveSettings();
		await app.workspace.getLeaf("tab").openFile(f);
		new Notice("Template created. It is now selected for LaTeX exports.");
		return f;
	} catch (e) { new Notice("Could not create the template: " + (e as Error).message); return null; }
}

let busy = false;

/** Covers the screen while the note is drawn at paper size behind it. */
export async function runExport(plugin: NoteExporterPlugin, file: TFile, s: ExportJob): Promise<ExportResult | null> {
	if (busy) { new Notice("An export is already running."); return null; }
	busy = true;
	let cancelled = false;
	const cover = document.body.createDiv({ cls: "note-exporter-cover" });
	const box = cover.createDiv({ cls: "note-exporter-status" });
	box.createDiv({ cls: "note-exporter-spinner" });
	const msg = box.createDiv({ text: "Starting…", attr: { "aria-live": "polite" } });
	let skip = false;
	const skipBtn = box.createEl("button", { text: "Export now without waiting" });
	skipBtn.hide();
	skipBtn.onclick = () => { skip = true; skipBtn.disabled = true; };
	const btn = box.createEl("button", { text: "Cancel" });
	btn.onclick = () => { cancelled = true; btn.disabled = true; msg.setText("Cancelling…"); };
	const progress: Progress = {
		set: (m) => { if (!cancelled) msg.setText(m); },
		check: () => { if (cancelled) throw new Cancelled(); },
		skippable: (on) => { skipBtn.toggle(on); return skip; },
	};
	try {
		const r = await exportNote(plugin.app, file, s, progress);
		new ResultModal(plugin.app, r).open();
		return r;
	} catch (e) {
		if (e instanceof Cancelled) new Notice("Export cancelled.");
		else {
			console.error("Note Exporter:", e);
			new Notice("Export failed: " + (e instanceof Error ? e.message : String(e)), 10000);
		}
		return null;
	} finally { cover.remove(); busy = false; }
}

class ResultModal extends Modal {
	constructor(app: App, private r: ExportResult) { super(app); }
	onOpen() {
		const { contentEl: el, r } = this;
		this.titleEl.setText("Export finished");
		for (const f of r.files) el.createEl("p", { text: f.path, cls: "note-exporter-path" });
		if (r.pages) el.createEl("p", { cls: "setting-item-description", text: `${r.pages} page${r.pages === 1 ? "" : "s"}` });
		if (r.warnings.length) {
			const w = el.createDiv({ cls: "note-exporter-warnings" });
			w.createEl("strong", { text: "Check these" });
			const ul = w.createEl("ul");
			r.warnings.forEach((t) => ul.createEl("li", { text: t }));
		}
		const row = new Setting(el);
		const shared = r.blobs.map((b, i) => new File([b.blob], r.files[i].name, { type: b.blob.type }));
		const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
		let canShare = false;
		try { canShare = !!nav.share && !!nav.canShare && nav.canShare({ files: shared }); } catch { /* not supported */ }
		const openExternal = () => (this.app as any).openWithDefaultApp?.(r.files[0].path);
		row.addButton((b) => b.setButtonText("Share").setCta().onClick(async () => {
			// Sharing must start directly from the tap, so there is nothing to wait for before this call.
			try { if (canShare) await nav.share({ files: shared }); else openExternal(); }
			catch (e) { if ((e as Error).name !== "AbortError") openExternal(); }
		}));
		if (/^(pdf|png)$/.test(r.files[0].extension)) row.addButton((b) => b.setButtonText("Open").onClick(() => { this.close(); void this.app.workspace.getLeaf("tab").openFile(r.files[0]); }));
		row.addButton((b) => b.setButtonText("Done").onClick(() => this.close()));
	}
	onClose() { this.contentEl.empty(); }
}
