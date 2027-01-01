import { App, PluginSettingTab, Setting, TFile, normalizePath } from "obsidian";
import type NoteExporterPlugin from "./main";
import { onlineRow, pageRows, qualityRows, templateRows, titleRows } from "./options";
import { FolderSuggest } from "./suggest";

export type Format = "pdf" | "html" | "png" | "docx" | "tex";
export const FORMATS: Record<Format, string> = {
	pdf: "PDF", html: "HTML (single file)", png: "PNG image", docx: "Word (.docx)", tex: "LaTeX (.tex)",
};
export const PAGE_SIZES: Record<string, { label: string; mm: [number, number] }> = {
	a4: { label: "A4", mm: [210, 297] }, letter: { label: "Letter", mm: [215.9, 279.4] }, legal: { label: "Legal", mm: [215.9, 355.6] },
	a5: { label: "A5", mm: [148, 210] }, a3: { label: "A3", mm: [297, 420] },
};

export const PDF_WITH = { obsidian: "Obsidian’s look", latex: "LaTeX template" };
export const TITLES = { auto: "Title property or file name", file: "File name", none: "None" };
export const AUTHORS = { auto: "Author property or my name", settings: "My name", none: "None" };

export const BOOK_LOOKS = { pages: "Like the notebook", text: "Like a note" };

export const QUALITIES = [
	{ id: "1", label: "Draft", scale: 1, jpeg: 0.8 },
	{ id: "1.5", label: "Small file", scale: 1.5, jpeg: 0.92 },
	{ id: "2", label: "Standard", scale: 2, jpeg: 0.92 },
	{ id: "3", label: "High", scale: 3, jpeg: 0.92 },
	{ id: "4", label: "Very high", scale: 4, jpeg: 0.95 },
	{ id: "6", label: "Maximum", scale: 6, jpeg: 0.95 },
];
export const DPI = { min: 72, max: 600 };

export interface ExportSettings {
	/** The format chosen last. */
	format: Format;
	/** The format the export window opens with, or "" for the one chosen last. */
	preferredFormat: Format | "";
	/** Whether choices made in the export window become the new defaults. */
	remember: boolean;
	/** Whether each format has a command of its own, and the ones that don't. */
	formatCommands: boolean;
	hiddenCommands: Format[];
	pageSize: string;
	landscape: boolean;
	marginMm: number;
	fontSize: number;
	theme: "light" | "dark";
	/** The id of an entry in QUALITIES, or "custom". */
	quality: string;
	customDpi: number;
	/** JPEG quality in percent. */
	customJpeg: number;
	pageNumbers: boolean;
	titleMode: keyof typeof TITLES | "custom";
	authorMode: keyof typeof AUTHORS | "custom";
	/** Whether notes embedded with ![[note]] are exported too. */
	includeEmbeds: boolean;
	includeFootnotes: boolean;
	useSnippets: boolean;
	/** How notebooks of the Defter plugin are exported, and whether that includes their empty pages. */
	bookLook: keyof typeof BOOK_LOOKS;
	bookEmpty: boolean;
	folder: string;
	waitSeconds: number;
	/** Whether to play Manim Live scenes, which runs the code in the note. */
	runManim: boolean;
	/** Whether scenes get the background of the page instead of black. */
	manimPage: boolean;
	fixPaste: boolean;
	author: string;
	templateFolder: string;
	/** Path of the chosen LaTeX template, or "" for the built-in one. */
	texTemplate: string;
	texNumbered: boolean;
	/** Whether PDFs look like the note in Obsidian, or are made from LaTeX with the chosen template. */
	pdfWith: keyof typeof PDF_WITH;
	/** Whether LaTeX may be sent to a server when this device can't make the PDF itself. */
	onlineLatex: boolean;
	onlineLatexUrl: string;
}

/** The settings for one export. Text typed for a single note is not saved. */
export interface ExportJob extends ExportSettings { customTitle?: string; customAuthor?: string }

export const DEFAULTS: ExportSettings = {
	format: "pdf", preferredFormat: "", remember: true, formatCommands: true, hiddenCommands: [], pageSize: "a4", landscape: false, marginMm: 18, fontSize: 14, theme: "light", quality: "2", customDpi: 240, customJpeg: 92,
	pageNumbers: true, titleMode: "auto", authorMode: "auto", includeEmbeds: true, includeFootnotes: true, useSnippets: true, bookLook: "pages", bookEmpty: false, folder: "Exports", waitSeconds: 60, runManim: false, manimPage: true,
	fixPaste: true, author: "", templateFolder: "LaTeX templates", texTemplate: "", texNumbered: false, pdfWith: "obsidian", onlineLatex: false, onlineLatexUrl: "https://latex.ytotech.com",
};

/** Fills in what is missing from saved settings, which can come from an older version. */
export function loadSettings(data: (Partial<ExportSettings> & { showTitle?: boolean }) | null): ExportSettings {
	const { showTitle, ...saved } = data || {};
	return { ...DEFAULTS, ...(showTitle === false ? { titleMode: "none" as const } : {}), ...saved };
}

export function qualityOf(s: ExportSettings): { scale: number; jpeg: number } {
	const clamp = (v: number, min: number, max: number, or: number) => Math.min(max, Math.max(min, Number.isFinite(v) ? v : or));
	if (s.quality === "custom") return { scale: clamp(s.customDpi, DPI.min, DPI.max, DEFAULTS.customDpi) / 96, jpeg: clamp(s.customJpeg, 10, 100, DEFAULTS.customJpeg) / 100 };
	return QUALITIES.find((q) => q.id === s.quality) || QUALITIES[2];
}

/** Notes and .tex or .latex files in the template folder. */
export function listTemplates(app: App, s: ExportSettings): TFile[] {
	const dir = normalizePath(s.templateFolder || "/");
	if (!s.templateFolder || dir === "/") return [];
	return app.vault.getFiles().filter((f) => f.path.startsWith(dir + "/") && /^(md|tex|latex)$/i.test(f.extension)).sort((a, b) => a.path.localeCompare(b.path));
}

export class ExportSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: NoteExporterPlugin) { super(app, plugin); }

	display() {
		const { containerEl: el } = this;
		const s = this.plugin.settings;
		const save = () => { void this.plugin.saveSettings(); };
		const redraw = () => { const y = el.scrollTop; this.display(); el.scrollTop = y; };
		const rows = { app: this.app, s, save, redraw, once: false };
		el.empty();
		new Setting(el).setName("Export folder").setDesc("Folder in your vault where exports are saved. Leave empty to save next to the note.")
			.addSearch((t) => {
				t.setPlaceholder("Exports").setValue(s.folder).onChange((v) => { s.folder = v.trim(); save(); });
				new FolderSuggest(this.app, t.inputEl, (v) => { s.folder = v; save(); });
			});
		new Setting(el).setName("Use my theme and CSS snippets").setDesc("Turn this off for a plain look if a theme exports badly. Styles from plugins are always kept.")
			.addToggle((t) => t.setValue(s.useSnippets).onChange((v) => { s.useSnippets = v; save(); }));
		new Setting(el).setName("Wait for diagrams").setDesc("Longest time, in seconds, to wait for TikZ, Mermaid and other plugins to finish drawing, and for each Manim scene.")
			.addSlider((t) => t.setLimits(10, 300, 10).setValue(s.waitSeconds).setDynamicTooltip().onChange((v) => { s.waitSeconds = v; save(); }));
		new Setting(el).setName("Run Manim scenes").setDesc("Play Manim Live scenes while exporting and show the last picture of each. This runs the code in the note, so only export notes that you trust.")
			.addToggle((t) => t.setValue(s.runManim).onChange((v) => { s.runManim = v; save(); redraw(); }));
		if (s.runManim) new Setting(el).setName("Match Manim scenes to the page").setDesc("Use the page background instead of black. On a light page, white text becomes dark and bright colors become darker. Scenes that set their own background keep it.")
			.addToggle((t) => t.setValue(s.manimPage).onChange((v) => { s.manimPage = v; save(); }));
		new Setting(el).setName("Fix pasted SVG").setDesc("Remove blank lines when you paste SVG code, because Obsidian shows the rest as code otherwise.")
			.addToggle((t) => t.setValue(s.fixPaste).onChange((v) => { s.fixPaste = v; save(); }));

		new Setting(el).setName("Commands").setHeading();
		new Setting(el).setName("A command for each format").setDesc("Export straight to one format, without the export window. Turn this off to keep only “Export current note…”.")
			.addToggle((t) => t.setValue(s.formatCommands).onChange((v) => { s.formatCommands = v; save(); redraw(); }));
		if (s.formatCommands) for (const f of Object.keys(FORMATS) as Format[])
			new Setting(el).setName(`Export as ${FORMATS[f]}`)
				.addToggle((t) => t.setValue(!s.hiddenCommands.includes(f)).onChange((v) => { s.hiddenCommands = s.hiddenCommands.filter((x) => x !== f).concat(v ? [] : f); save(); }));

		new Setting(el).setName("Default options").setDesc("The export window starts with these, and the commands for each format use them.").setHeading();
		new Setting(el).setName("Preferred format").setDesc("Selected when the export window opens.")
			.addDropdown((d) => d.addOption("", "Last used").addOptions(FORMATS).setValue(s.preferredFormat).onChange((v) => { s.preferredFormat = v as Format | ""; save(); }));
		new Setting(el).setName("Remember choices").setDesc("Keep what you choose in the export window as the new default. When this is off, use “Save as default” there.")
			.addToggle((t) => t.setValue(s.remember).onChange((v) => { s.remember = v; save(); }));
		titleRows(el, rows);
		new Setting(el).setName("My name").setDesc("The author when a note has no author property.")
			.addText((t) => t.setValue(s.author).onChange((v) => { s.author = v.trim(); save(); }));
		pageRows(el, rows);
		new Setting(el).setName("Colours").addDropdown((d) => d.addOptions({ light: "Light", dark: "Dark" }).setValue(s.theme).onChange((v) => { s.theme = v as "light" | "dark"; save(); }));
		new Setting(el).setName("Make PDFs with").setDesc("A LaTeX template needs a LaTeX program on this computer, or the online service below.")
			.addDropdown((d) => d.addOptions(PDF_WITH).setValue(s.pdfWith).onChange((v) => { s.pdfWith = v as ExportSettings["pdfWith"]; save(); }));
		qualityRows(el, rows);
		new Setting(el).setName("Page numbers").setDesc("PDF only.")
			.addToggle((t) => t.setValue(s.pageNumbers).onChange((v) => { s.pageNumbers = v; save(); }));
		new Setting(el).setName("Page margin").setDesc("In millimetres.")
			.addSlider((t) => t.setLimits(5, 40, 1).setValue(s.marginMm).setDynamicTooltip().onChange((v) => { s.marginMm = v; save(); }));
		new Setting(el).setName("Text size").setDesc("In pixels. 14 px prints at about 10.5 pt.")
			.addSlider((t) => t.setLimits(9, 24, 1).setValue(s.fontSize).setDynamicTooltip().onChange((v) => { s.fontSize = v; save(); }));

		new Setting(el).setName("LaTeX").setHeading();
		new Setting(el).setName("Template folder").setDesc("Notes, .tex files from journals and Pandoc templates in this folder can be chosen when you export to LaTeX. Keep class files and logos next to the template.")
			.addSearch((t) => {
				t.setPlaceholder("LaTeX templates").setValue(s.templateFolder).onChange((v) => { s.templateFolder = v.trim(); save(); });
				new FolderSuggest(this.app, t.inputEl, (v) => { s.templateFolder = v; save(); redraw(); });
			});
		templateRows(el, rows);
		onlineRow(el, rows);
		if (s.onlineLatex) new Setting(el).setName("Address of the service").setDesc("Any server that runs LaTeX-on-HTTP, such as your own.")
			.addText((t) => t.setPlaceholder(DEFAULTS.onlineLatexUrl).setValue(s.onlineLatexUrl).onChange((v) => { s.onlineLatexUrl = /^https?:\/\/\S+$/i.test(v.trim()) ? v.trim() : DEFAULTS.onlineLatexUrl; save(); }));
	}
}
