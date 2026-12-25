import { App, PluginSettingTab, Setting, TFile, normalizePath } from "obsidian";
import type NoteExporterPlugin from "./main";

export type Format = "pdf" | "html" | "png" | "docx" | "tex";
export const FORMATS: Record<Format, string> = {
	pdf: "PDF", html: "HTML (single file)", png: "PNG image", docx: "Word (.docx)", tex: "LaTeX (.tex)",
};
export const PAGE_SIZES: Record<string, { label: string; mm: [number, number] }> = {
	a4: { label: "A4", mm: [210, 297] }, letter: { label: "Letter", mm: [215.9, 279.4] }, legal: { label: "Legal", mm: [215.9, 355.6] },
	a5: { label: "A5", mm: [148, 210] }, a3: { label: "A3", mm: [297, 420] },
};

export interface ExportSettings {
	format: Format;
	pageSize: string;
	landscape: boolean;
	marginMm: number;
	fontSize: number;
	theme: "light" | "dark";
	quality: "1.5" | "2" | "3";
	pageNumbers: boolean;
	showTitle: boolean;
	useSnippets: boolean;
	folder: string;
	waitSeconds: number;
	fixPaste: boolean;
	author: string;
	templateFolder: string;
	/** Path of the chosen LaTeX template, or "" for the built-in one. */
	texTemplate: string;
	texNumbered: boolean;
}
export const DEFAULTS: ExportSettings = {
	format: "pdf", pageSize: "a4", landscape: false, marginMm: 18, fontSize: 14, theme: "light", quality: "2",
	pageNumbers: true, showTitle: true, useSnippets: true, folder: "Exports", waitSeconds: 60,
	fixPaste: true, author: "", templateFolder: "LaTeX templates", texTemplate: "", texNumbered: false,
};

/** Notes and .tex files in the template folder. */
export function listTemplates(app: App, s: ExportSettings): TFile[] {
	const dir = normalizePath(s.templateFolder || "/");
	if (!s.templateFolder || dir === "/") return [];
	return app.vault.getFiles().filter((f) => f.path.startsWith(dir + "/") && /^(md|tex)$/i.test(f.extension)).sort((a, b) => a.path.localeCompare(b.path));
}

export class ExportSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: NoteExporterPlugin) { super(app, plugin); }

	display() {
		const { containerEl: el } = this;
		const s = this.plugin.settings;
		const save = () => this.plugin.saveSettings();
		el.empty();
		new Setting(el).setName("Export folder").setDesc("Folder in your vault where exports are saved. Leave empty to save next to the note.")
			.addText((t) => t.setPlaceholder("Exports").setValue(s.folder).onChange((v) => { s.folder = v.trim(); save(); }));
		new Setting(el).setName("Show note title").setDesc("Put the file name at the top as a heading, unless the note already starts with it.")
			.addToggle((t) => t.setValue(s.showTitle).onChange((v) => { s.showTitle = v; save(); }));
		new Setting(el).setName("Page numbers").setDesc("PDF only.")
			.addToggle((t) => t.setValue(s.pageNumbers).onChange((v) => { s.pageNumbers = v; save(); }));
		new Setting(el).setName("Page margin").setDesc("In millimetres.")
			.addSlider((t) => t.setLimits(5, 40, 1).setValue(s.marginMm).setDynamicTooltip().onChange((v) => { s.marginMm = v; save(); }));
		new Setting(el).setName("Text size").setDesc("In pixels. 14 px prints at about 10.5 pt.")
			.addSlider((t) => t.setLimits(9, 24, 1).setValue(s.fontSize).setDynamicTooltip().onChange((v) => { s.fontSize = v; save(); }));
		new Setting(el).setName("Use my theme and CSS snippets").setDesc("Turn this off for a plain look if a theme exports badly. Styles from plugins are always kept.")
			.addToggle((t) => t.setValue(s.useSnippets).onChange((v) => { s.useSnippets = v; save(); }));
		new Setting(el).setName("Wait for diagrams").setDesc("Longest time, in seconds, to wait for TikZ, Mermaid and other plugins to finish drawing.")
			.addSlider((t) => t.setLimits(10, 300, 10).setValue(s.waitSeconds).setDynamicTooltip().onChange((v) => { s.waitSeconds = v; save(); }));
		new Setting(el).setName("Fix pasted SVG").setDesc("Remove blank lines when you paste SVG code, because Obsidian shows the rest as code otherwise.")
			.addToggle((t) => t.setValue(s.fixPaste).onChange((v) => { s.fixPaste = v; save(); }));
		new Setting(el).setName("LaTeX").setHeading();
		new Setting(el).setName("Template folder").setDesc("Notes and .tex files in this folder can be chosen as a template when you export to LaTeX. Put class files and logos next to the template.")
			.addText((t) => t.setPlaceholder("LaTeX templates").setValue(s.templateFolder).onChange((v) => { s.templateFolder = v.trim(); save(); }));
		new Setting(el).setName("Author").setDesc("Used for {{author}} when a note has no author property.")
			.addText((t) => t.setValue(s.author).onChange((v) => { s.author = v.trim(); save(); }));
	}
}
