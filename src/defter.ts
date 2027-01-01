import type { App, Component, TFile } from "obsidian";
import type { ExportJob } from "./settings";

interface DrawnPage { el: HTMLElement; title: string; part: string }
/** What the Defter plugin offers: its notebooks and inserts, drawn page by page in their real size. */
interface Defter {
	version: number;
	active(): TFile | null;
	kindOf(file: TFile): "notebook" | "insert" | null;
	draw(file: TFile, into: HTMLElement, component: Component, options: { empty: boolean; scale: number; progress(done: number, all: number): void }): Promise<DrawnPage[]>;
}
/** One page of a notebook, in px. */
export interface BookPage { title: string; part: string; w: number; h: number }

function defter(app: App): Defter | null {
	const api = (app as unknown as { plugins?: { plugins?: Record<string, { api?: Partial<Defter> }> } }).plugins?.plugins?.defter?.api;
	return api?.version === 1 && typeof api.draw === "function" && typeof api.kindOf === "function" && typeof api.active === "function" ? (api as Defter) : null;
}

/** The note that is open. A notebook of Defter has a view of its own, which Obsidian doesn't count as a note. */
export function openNote(app: App): TFile | null {
	const f = app.workspace.getActiveFile() ?? defter(app)?.active() ?? null;
	return f?.extension === "md" ? f : null;
}

export const isBook = (app: App, file: TFile): boolean => !!defter(app)?.kindOf(file);
/** Whether to export the pages as they look. Word and LaTeX are for editing, so they get the text. */
export const asPages = (app: App, file: TFile, s: ExportJob): boolean => s.bookLook === "pages" && (s.format === "pdf" || s.format === "png" || s.format === "html") && isBook(app, file);

export async function drawBook(app: App, file: TFile, into: HTMLElement, component: Component, options: Parameters<Defter["draw"]>[3]): Promise<BookPage[]> {
	const api = defter(app);
	if (!api) throw new Error("Defter is turned off.");
	const pages = await api.draw(file, into, component, options);
	// Measured later, as pictures can still make a page taller.
	return pages.map(({ el, title, part }) => {
		el.classList.add("note-exporter-page");
		return { title, part, get w() { return el.getBoundingClientRect().width; }, get h() { return el.getBoundingClientRect().height; } };
	});
}
