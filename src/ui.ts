import { App, Modal, Notice, Setting, TFile } from "obsidian";
import type NoteExporterPlugin from "./main";
import { ExportResult, exportNote } from "./export";
import { ExportSettings, FORMATS, Format, PAGE_SIZES } from "./settings";
import { Cancelled, Progress } from "./util";

export class ExportModal extends Modal {
	constructor(app: App, private plugin: NoteExporterPlugin, private file: TFile) { super(app); }
	onOpen() { this.titleEl.setText(`Export “${this.file.basename}”`); this.draw(); }
	private draw() {
		const el = this.contentEl, s = this.plugin.settings;
		el.empty();
		const save = () => { void this.plugin.saveSettings(); };
		new Setting(el).setName("Format").addDropdown((d) => d.addOptions(FORMATS).setValue(s.format).onChange((v) => { s.format = v as Format; save(); this.draw(); }));
		const paged = s.format === "pdf" || s.format === "docx" || s.format === "tex";
		if (paged) {
			const sizes: Record<string, string> = {};
			for (const k of Object.keys(PAGE_SIZES)) sizes[k] = PAGE_SIZES[k].label;
			new Setting(el).setName("Page size").addDropdown((d) => d.addOptions(sizes).setValue(s.pageSize).onChange((v) => { s.pageSize = v; save(); }));
			new Setting(el).setName("Landscape").addToggle((t) => t.setValue(s.landscape).onChange((v) => { s.landscape = v; save(); }));
		}
		if (s.format === "pdf" || s.format === "png" || s.format === "html")
			new Setting(el).setName("Colours").addDropdown((d) => d.addOptions({ light: "Light", dark: "Dark" }).setValue(s.theme).onChange((v) => { s.theme = v as "light" | "dark"; save(); }));
		if (s.format === "pdf" || s.format === "png")
			new Setting(el).setName("Quality").setDesc("Higher is sharper, but slower and larger.").addDropdown((d) => d.addOptions({ "1.5": "Small file", "2": "Standard", "3": "Best" }).setValue(s.quality).onChange((v) => { s.quality = v as ExportSettings["quality"]; save(); }));
		if (s.format === "html") el.createEl("p", { cls: "setting-item-description", text: "One file that works offline. Open it in Safari and choose Print to get a PDF with vector text." });
		if (s.format === "docx") el.createEl("p", { cls: "setting-item-description", text: "Text and tables can be edited. Equations and diagrams are added as pictures." });
		if (s.format === "tex") el.createEl("p", { cls: "setting-item-description", text: "Math and TikZ stay as source code. If the note has images, you get a ZIP that contains them." });
		new Setting(el).addButton((b) => b.setButtonText("Export").setCta().onClick(() => { this.close(); void runExport(this.plugin, this.file, { ...s }); }));
	}
	onClose() { this.contentEl.empty(); }
}

let busy = false;

/** Covers the screen while the note is drawn at paper size behind it. */
export async function runExport(plugin: NoteExporterPlugin, file: TFile, s: ExportSettings): Promise<ExportResult | null> {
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
