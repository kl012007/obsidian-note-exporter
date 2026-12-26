import { App, Setting } from "obsidian";
import { findLatex } from "./compile";
import { importTemplate } from "./importer";
import { AUTHORS, DPI, ExportJob, PAGE_SIZES, QUALITIES, TITLES, listTemplates } from "./settings";
import { TemplateSuggest, templateName } from "./suggest";

/** Options that both the export window and the settings tab show. */
export interface Rows {
	app: App;
	s: ExportJob;
	save(): void;
	redraw(): void;
	/** Also offer choices that only make sense for one note. */
	once: boolean;
}

export function titleRows(el: HTMLElement, { s, save, redraw, once }: Rows) {
	const custom: Record<string, string> = once ? { custom: "Custom…" } : {};
	new Setting(el).setName("Title").addDropdown((d) => d.addOptions({ ...TITLES, ...custom }).setValue(s.titleMode).onChange((v) => { s.titleMode = v as ExportJob["titleMode"]; save(); redraw(); }));
	if (s.titleMode === "custom") new Setting(el).setName("Custom title").setDesc("For this note only.").addText((t) => t.setValue(s.customTitle || "").onChange((v) => { s.customTitle = v; }));
	new Setting(el).setName("Author").setDesc(once ? "" : "Shown under the title.").addDropdown((d) => d.addOptions({ ...AUTHORS, ...custom }).setValue(s.authorMode).onChange((v) => { s.authorMode = v as ExportJob["authorMode"]; save(); redraw(); }));
	if (s.authorMode === "custom") new Setting(el).setName("Custom author").setDesc("For this note only.").addText((t) => t.setValue(s.customAuthor || "").onChange((v) => { s.customAuthor = v; }));
	new Setting(el).setName("Include embedded notes").setDesc("Notes shown inside the note with ![[note]].")
		.addToggle((t) => t.setValue(s.includeEmbeds).onChange((v) => { s.includeEmbeds = v; save(); }));
	new Setting(el).setName("Include footnotes").addToggle((t) => t.setValue(s.includeFootnotes).onChange((v) => { s.includeFootnotes = v; save(); }));
}

export function pageRows(el: HTMLElement, { s, save }: Rows) {
	const sizes = Object.fromEntries(Object.entries(PAGE_SIZES).map(([k, v]) => [k, v.label]));
	new Setting(el).setName("Page size").addDropdown((d) => d.addOptions(sizes).setValue(s.pageSize).onChange((v) => { s.pageSize = v; save(); }));
	new Setting(el).setName("Landscape").addToggle((t) => t.setValue(s.landscape).onChange((v) => { s.landscape = v; save(); }));
}

export function qualityRows(el: HTMLElement, { s, save, redraw }: Rows) {
	new Setting(el).setName("Quality").setDesc("For PDF and PNG. Higher is sharper, but slower and larger.").addDropdown((d) => {
		for (const q of QUALITIES) d.addOption(q.id, `${q.label} (${q.scale * 96} dpi)`);
		d.addOption("custom", "Custom…").setValue(s.quality).onChange((v) => { s.quality = v; save(); redraw(); });
	});
	if (s.quality !== "custom") return;
	new Setting(el).setName("Resolution").setDesc(`In dpi, from ${DPI.min} to ${DPI.max}.`).addText((t) => {
		t.inputEl.type = "number";
		t.inputEl.min = String(DPI.min);
		t.inputEl.max = String(DPI.max);
		t.setValue(String(s.customDpi)).onChange((v) => { if (parseFloat(v) > 0) { s.customDpi = parseFloat(v); save(); } });
	});
	new Setting(el).setName("Image quality").setDesc("In percent. Lower makes a smaller PDF. PNG images always keep full quality.")
		.addSlider((t) => t.setLimits(40, 100, 1).setValue(s.customJpeg).setDynamicTooltip().onChange((v) => { s.customJpeg = v; save(); }));
}

export function templateRows(el: HTMLElement, { app, s, save, redraw }: Rows): Setting {
	if (s.texTemplate && !listTemplates(app, s).some((f) => f.path === s.texTemplate)) { s.texTemplate = ""; save(); }
	const row = new Setting(el).setName("Template").setDesc(`Type to search the folder “${s.templateFolder}”.`)
		.addSearch((t) => {
			const shown = () => templateName(s, s.texTemplate);
			t.setPlaceholder("Search templates").setValue(shown());
			new TemplateSuggest(app, t.inputEl, s, (path) => { s.texTemplate = path; save(); t.inputEl.blur(); });
			t.inputEl.addEventListener("focus", () => t.inputEl.select());
			// Only a suggestion can be chosen, so anything else goes back to the current template.
			t.inputEl.addEventListener("blur", () => { t.setValue(shown()); });
		})
		.addExtraButton((b) => b.setIcon("folder-input").setTooltip("Add a downloaded template (.zip or .tex)").onClick(async () => {
			const path = await importTemplate(app, s);
			if (path) { s.texTemplate = path; save(); redraw(); }
		}));
	new Setting(el).setName("Number headings").setDesc("Turn this on if the template has a table of contents. Sample papers from journals set this themselves.").addToggle((t) => t.setValue(s.texNumbered).onChange((v) => { s.texNumbered = v; save(); }));
	return row;
}

/** Lets LaTeX be sent to a server. Says what that means, because it leaves the device. */
export function onlineRow(el: HTMLElement, { s, save, redraw }: Rows) {
	const host = s.onlineLatexUrl.replace(/^https?:\/\//, "").replace(/\/.*$/, ""), here = findLatex().length > 0;
	new Setting(el).setName("Online LaTeX service").setDesc(`${here ? "Used for a PDF only if LaTeX on this computer can't make it." : "This device has no LaTeX program, so a PDF with a LaTeX template needs this."} The text and pictures of the note are sent to ${host}, so leave it off for private notes.`)
		.addToggle((t) => t.setValue(s.onlineLatex).onChange((v) => { s.onlineLatex = v; save(); redraw(); }));
}
