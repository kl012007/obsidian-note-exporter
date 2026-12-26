import { AbstractInputSuggest, App, TFile, TFolder, normalizePath, prepareFuzzySearch } from "obsidian";
import { ExportSettings, listTemplates } from "./settings";

/** Best matches first. Everything, in its own order, when nothing has been typed. */
function match<T>(items: T[], query: string, text: (x: T) => string): T[] {
	if (!query.trim()) return items;
	const search = prepareFuzzySearch(query.trim());
	return items.map((x) => ({ x, r: search(text(x)) })).filter((m) => m.r).sort((a, b) => b.r!.score - a.r!.score).map((m) => m.x);
}

/** Suggests folders of the vault while typing. */
export class FolderSuggest extends AbstractInputSuggest<string> {
	constructor(app: App, private input: HTMLInputElement, private pick: (path: string) => void) { super(app, input); }
	getSuggestions(query: string): string[] {
		const all = this.app.vault.getAllLoadedFiles().filter((f): f is TFolder => f instanceof TFolder && f.path !== "/").map((f) => f.path).sort((a, b) => a.localeCompare(b));
		return match(all, query, (x) => x);
	}
	renderSuggestion(path: string, el: HTMLElement) { el.setText(path); }
	selectSuggestion(path: string) { this.setValue(path); this.pick(path); this.close(); }
}

/** Name of a template in the list, which is its path inside the template folder. */
export function templateName(s: ExportSettings, path: string): string {
	if (!path) return "Built-in";
	const dir = normalizePath(s.templateFolder) + "/";
	return (path.startsWith(dir) ? path.slice(dir.length) : path).replace(/\.md$/, "");
}

/** Suggests the templates in the template folder while typing. "" stands for the built-in one. */
export class TemplateSuggest extends AbstractInputSuggest<string> {
	constructor(app: App, private input: HTMLInputElement, private s: ExportSettings, private pick: (path: string) => void) { super(app, input); }
	async getSuggestions(query: string): Promise<string[]> {
		const files: TFile[] = [];
		for (const f of listTemplates(this.app, this.s)) if (await this.isWhole(f)) files.push(f);
		// Show everything until the name is changed.
		return match(["", ...files.map((f) => f.path)], query === templateName(this.s, this.s.texTemplate) ? "" : query, (p) => templateName(this.s, p));
	}
	/** Leaves out chapters and other parts that a template loads. */
	private async isWhole(f: TFile): Promise<boolean> {
		return f.extension === "md" || /\\documentclass|\$body\$|\$\{body\}|\{\{\s*content\s*\}\}/.test(await this.app.vault.cachedRead(f));
	}
	renderSuggestion(path: string, el: HTMLElement) { el.setText(templateName(this.s, path)); }
	selectSuggestion(path: string) { this.setValue(templateName(this.s, path)); this.pick(path); this.close(); }
}
