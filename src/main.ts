import { Notice, Plugin, TAbstractFile, TFile } from "obsidian";
import { DEFAULTS, ExportSettingTab, ExportSettings, FORMATS, Format } from "./settings";
import { ExportModal, runExport } from "./ui";

export default class NoteExporterPlugin extends Plugin {
	settings: ExportSettings = { ...DEFAULTS };

	async onload() {
		this.settings = Object.assign({}, DEFAULTS, await this.loadData());
		this.addSettingTab(new ExportSettingTab(this.app, this));
		this.addRibbonIcon("file-output", "Export note", () => {
			const f = this.app.workspace.getActiveFile();
			if (f && f.extension === "md") new ExportModal(this.app, this, f).open();
			else new Notice("Open a note first.");
		});
		this.addCommand({ id: "export", name: "Export current note…", checkCallback: (c) => this.withNote(c, (f) => new ExportModal(this.app, this, f).open()) });
		for (const fmt of Object.keys(FORMATS) as Format[])
			this.addCommand({ id: "export-" + fmt, name: "Export as " + FORMATS[fmt], checkCallback: (c) => this.withNote(c, (f) => { void this.exportFile(f, { format: fmt }); }) });
		this.registerEvent(this.app.workspace.on("file-menu", (menu, f: TAbstractFile) => {
			if (f instanceof TFile && f.extension === "md") menu.addItem((i) => i.setTitle("Export note…").setIcon("file-output").setSection("action").onClick(() => new ExportModal(this.app, this, f).open()));
		}));
	}

	exportFile(f: TFile, over: Partial<ExportSettings> = {}) { return runExport(this, f, { ...this.settings, ...over }); }

	private withNote(checking: boolean, run: (f: TFile) => void): boolean {
		const f = this.app.workspace.getActiveFile();
		if (!f || f.extension !== "md") return false;
		if (!checking) run(f);
		return true;
	}

	saveSettings() { return this.saveData(this.settings); }
}
