import { App, Setting, normalizePath } from "obsidian";
import { AUTHORS, DPI, ExportJob, PAGE_SIZES, QUALITIES, TITLES, listTemplates } from "./settings";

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

export function templateRows(el: HTMLElement, { app, s, save }: Rows): Setting {
	const names: Record<string, string> = { "": "Built-in" };
	for (const f of listTemplates(app, s)) names[f.path] = f.path.slice(normalizePath(s.templateFolder).length + 1).replace(/\.md$/, "");
	if (!(s.texTemplate in names)) { s.texTemplate = ""; save(); }
	const row = new Setting(el).setName("Template").setDesc(`From the folder “${s.templateFolder}”.`)
		.addDropdown((d) => d.addOptions(names).setValue(s.texTemplate).onChange((v) => { s.texTemplate = v; save(); }));
	new Setting(el).setName("Number headings").setDesc("Turn this on if the template has a table of contents.").addToggle((t) => t.setValue(s.texNumbered).onChange((v) => { s.texNumbered = v; save(); }));
	return row;
}
