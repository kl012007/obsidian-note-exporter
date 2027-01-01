import { Editor, EventRef, Menu, Notice, Plugin, TAbstractFile, TFile } from "obsidian";
import { openNote } from "./defter";
import { importTemplate } from "./importer";
import { DEFAULTS, ExportJob, ExportSettingTab, ExportSettings, FORMATS, Format, loadSettings } from "./settings";
import { fixPastedSvg, fixSvg, inFence } from "./svg";
import { ExportModal, newTemplate, runExport } from "./ui";

export default class NoteExporterPlugin extends Plugin {
	settings: ExportSettings = { ...DEFAULTS };

	async onload() {
		this.settings = loadSettings(await this.loadData());
		this.addSettingTab(new ExportSettingTab(this.app, this));
		this.addRibbonIcon("file-output", "Export note", () => {
			const f = openNote(this.app);
			if (f) new ExportModal(this.app, this, f).open();
			else new Notice("Open a note first.");
		});
		this.addCommand({ id: "export", name: "Export current note…", checkCallback: (c) => this.withNote(c, (f) => new ExportModal(this.app, this, f).open()) });
		for (const fmt of Object.keys(FORMATS) as Format[])
			this.addCommand({ id: "export-" + fmt, name: "Export as " + FORMATS[fmt], checkCallback: (c) => this.hasCommand(fmt) && this.withNote(c, (f) => { void this.exportFile(f, { format: fmt }); }) });
		this.addCommand({ id: "add-latex-template", name: "Add downloaded LaTeX template", callback: async () => {
			const path = await importTemplate(this.app, this.settings);
			if (path) { this.settings.texTemplate = path; await this.saveSettings(); }
		} });
		this.addCommand({ id: "new-latex-template", name: "Create LaTeX template", callback: () => { void newTemplate(this); } });
		this.addCommand({
			id: "fix-svg", name: "Fix SVG code in this note",
			editorCallback: (ed) => {
				const old = ed.getValue(), fixed = fixSvg(old);
				if (old === fixed) { new Notice("No SVG code needs fixing."); return; }
				// Replace only the part that changed, so the cursor and undo history survive.
				let a = 0, b = 0;
				while (a < fixed.length && old[a] === fixed[a]) a++;
				while (b < Math.min(old.length, fixed.length) - a && old[old.length - 1 - b] === fixed[fixed.length - 1 - b]) b++;
				ed.replaceRange(fixed.slice(a, fixed.length - b), ed.offsetToPos(a), ed.offsetToPos(old.length - b));
				new Notice("SVG code fixed.");
			},
		});
		this.registerEvent(this.app.workspace.on("editor-paste", (evt, ed) => this.pasteSvg(evt, ed)));
		const inMenu = (menu: Menu, f: TAbstractFile) => {
			if (f instanceof TFile && f.extension === "md") menu.addItem((i) => i.setTitle("Export note…").setIcon("file-output").setSection("action").onClick(() => new ExportModal(this.app, this, f).open()));
		};
		this.registerEvent(this.app.workspace.on("file-menu", inMenu));
		// The menus of notebooks on the shelf of Defter.
		this.registerEvent((this.app.workspace as unknown as { on(name: string, run: typeof inMenu): EventRef }).on("defter:menu", inMenu));
	}

	exportFile(f: TFile, over: Partial<ExportJob> = {}) { return runExport(this, f, { ...this.settings, ...over }); }

	private hasCommand(f: Format) { return this.settings.formatCommands && !this.settings.hiddenCommands.includes(f); }

	private pasteSvg(evt: ClipboardEvent, ed: Editor) {
		if (!this.settings.fixPaste || evt.defaultPrevented) return;
		const svg = fixPastedSvg(evt.clipboardData?.getData("text/plain") || "");
		if (!svg) return;
		const from = ed.getCursor("from"), to = ed.getCursor("to");
		if (inFence(ed.getRange({ line: 0, ch: 0 }, from))) return;
		evt.preventDefault();
		// SVG only displays as a block of its own, so give it blank lines where text touches it.
		const line = (n: number) => (n >= 0 && n < ed.lineCount() ? ed.getLine(n) : "");
		const before = line(from.line).slice(0, from.ch).trim() ? "\n\n" : line(from.line - 1).trim() ? "\n" : "";
		const after = line(to.line).slice(to.ch).trim() ? "\n\n" : line(to.line + 1).trim() ? "\n" : "";
		ed.replaceSelection(before + svg + after);
	}

	private withNote(checking: boolean, run: (f: TFile) => void): boolean {
		const f = openNote(this.app);
		if (!f) return false;
		if (!checking) run(f);
		return true;
	}

	/** Keeps the choices made in the export window, except text that was typed for one note. */
	setDefaults(job: ExportJob) {
		const { customTitle: _t, customAuthor: _a, titleMode, authorMode, preferredFormat: _p, ...rest } = job;
		Object.assign(this.settings, rest);
		if (titleMode !== "custom") this.settings.titleMode = titleMode;
		if (authorMode !== "custom") this.settings.authorMode = authorMode;
		void this.saveSettings();
	}

	saveSettings() { return this.saveData(this.settings); }
}
