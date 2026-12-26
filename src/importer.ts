import { App, Notice, TFile, normalizePath } from "obsidian";
import type { ExportSettings } from "./settings";
import { readZip } from "./zip";

interface Part { name: string; data: Uint8Array }
const TEXT = /\.(tex|latex|cls|sty|clo|cfg|def|ldf|fd|bst|bbx|cbx|lbx|bib)$/i;
const ASSET = /\.(png|jpe?g|pdf|eps|svg|[ot]tf)$/i;
const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/** Lets the user pick a template as it was downloaded, and resolves with the chosen files. Empty if nothing was picked. */
function pickFiles(): Promise<File[]> {
	return new Promise((done) => {
		// No file types are set, because phones would then refuse .cls and .sty files.
		const input = createEl("input", { type: "file", attr: { multiple: "" } });
		input.onchange = () => done(Array.from(input.files || []));
		input.addEventListener("cancel", () => done([]));
		input.click();
	});
}

/** Copies a downloaded template into the template folder and returns the path of its main file, or null. */
export async function importTemplate(app: App, s: ExportSettings, files?: File[]): Promise<string | null> {
	const picked = files || await pickFiles();
	if (!picked.length) return null;
	try {
		let parts: Part[] = [], label = "";
		for (const f of picked) {
			const data = new Uint8Array(await f.arrayBuffer());
			if (/\.zip$/i.test(f.name)) {
				parts.push(...await readZip(data, (n) => (TEXT.test(n) || ASSET.test(n)) && !/(^|\/)(\.|__MACOSX\/)/.test(n) && !n.startsWith("/")));
				label ||= f.name;
			} else if (TEXT.test(f.name) || ASSET.test(f.name)) parts.push({ name: f.name, data });
		}
		const read = (p: Part) => new TextDecoder().decode(p.data);
		const mains = parts.filter((p) => /\.(tex|latex)$/i.test(p.name) && /^[^%\n]*\\documentclass/m.test(read(p)));
		if (!mains.length) throw new Error(parts.some((p) => /\.(cls|sty)$/i.test(p.name)) ? "There is only a class or style file. Add its .tex file too, or the whole ZIP." : "There is no .tex file with a template in it.");
		// Templates often come with more examples. The best guess is the one closest to the top with a telling name.
		const rank = (p: Part) => p.name.split("/").length * 10 - (/template|main|article/i.test(base(p.name)) ? 5 : /sample|example|paper|thesis/i.test(base(p.name)) ? 3 : 0);
		const main = mains.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))[0];
		// The folder of the main file becomes the folder of the template, because it loads its files from there.
		const root = main.name.slice(0, main.name.length - base(main.name).length);
		const pictures = parts.filter((p) => /\.(tex|latex|cls|sty)$/i.test(p.name)).flatMap((p) => Array.from(read(p).matchAll(/\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g), (m) => base(m[1].trim()).replace(/\.\w+$/, "")));
		// Leaves out manuals and finished samples, which nothing loads.
		parts = parts.filter((p) => p.name.startsWith(root) && (TEXT.test(p.name) || /\.[ot]tf$/i.test(p.name) || pictures.includes(base(p.name).replace(/\.\w+$/, ""))));

		if (!s.templateFolder) s.templateFolder = "LaTeX templates";
		const clean = (n: string) => n.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "");
		const name = clean((label || base(main.name)).replace(/\.\w+$/, "")) || "Template";
		let dir = "";
		for (let i = 1; ; i++) if (!(await app.vault.adapter.exists(dir = normalizePath(`${s.templateFolder}/${name}${i > 1 ? " " + i : ""}`)))) break;
		const made = new Set<string>();
		let path = "";
		for (const p of parts) {
			const inner = p.name.slice(root.length);
			if (inner.split("/").some((x) => !x || x === "..")) continue;
			const to = normalizePath(`${dir}/${inner}`), steps = to.split("/").slice(0, -1);
			for (let i = 1; i <= steps.length; i++) {
				const d = steps.slice(0, i).join("/");
				if (!made.has(d) && !(await app.vault.adapter.exists(d))) await app.vault.createFolder(d);
				made.add(d);
			}
			const f = await app.vault.createBinary(to, p.data.slice().buffer);
			if (p === main) path = (f as TFile).path;
		}
		const others = mains.filter((m) => m !== main && m.name.startsWith(root)).length;
		new Notice(`Template added and selected: ${base(path)}.${others ? ` ${others} more in the same folder can be chosen under “Template”.` : ""}`, 8000);
		return path;
	} catch (e) { new Notice("Could not add the template: " + (e as Error).message, 10000); return null; }
}
