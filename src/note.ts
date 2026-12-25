import { App, TFile } from "obsidian";
import type { ExportJob } from "./settings";

export interface NoteHead {
	/** "" when no title is wanted. */
	title: string;
	authors: string[];
	properties: Record<string, unknown>;
}

/** Text of a note property, without link brackets. */
export const plain = (v: unknown): string => {
	if (v === null || v === undefined) return "";
	if (Array.isArray(v)) return v.map(plain).filter(Boolean).join(", ");
	if (typeof v === "object") return plain((v as { name?: unknown }).name);
	return String(v).replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1");
};

/** Works out which title and author to print, from the options and the note's properties. */
export function noteHead(app: App, file: TFile, s: ExportJob): NoteHead {
	const properties = { ...(app.metadataCache.getFileCache(file)?.frontmatter || {}) } as Record<string, unknown>;
	delete properties.position;
	const own = plain(properties.title).trim() || file.basename;
	const title = s.titleMode === "none" ? "" : s.titleMode === "file" ? file.basename : (s.titleMode === "custom" && s.customTitle?.trim()) || own;
	const named = properties.author ?? properties.authors;
	const fromNote = (Array.isArray(named) ? named : [named]).map((a) => plain(a).trim()).filter(Boolean);
	const mine = s.author ? [s.author] : [];
	const custom = s.authorMode === "custom" && s.customAuthor?.trim();
	const authors = s.authorMode === "none" ? [] : s.authorMode === "settings" ? mine : custom ? [custom] : fromNote.length ? fromNote : mine;
	return { title, authors, properties };
}

/** Leaves out ![[notes]] embedded in the note, but keeps pictures and other files. */
export function dropNoteEmbeds(app: App, file: TFile, md: string): string {
	const isNote = (target: string) => {
		let path = target.split(/[|#]/)[0].trim();
		try { path = decodeURIComponent(path); } catch { /* as is */ }
		// ![[#Heading]] embeds a part of this same note.
		if (!path) return target.trim().startsWith("#");
		const f = app.metadataCache.getFirstLinkpathDest(path, file.path);
		return f ? f.extension === "md" : /(^|\/)[^./]+$|\.md$/i.test(path);
	};
	let fence = "";
	return md.split("\n").map((line) => {
		const f = /^\s*(?:> ?)*(`{3,}|~{3,})(.*)$/.exec(line);
		if (f) {
			if (!fence) fence = f[1];
			else if (f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = "";
			return line;
		}
		if (fence) return line;
		return line.replace(/(`+)(?:(?!\1)[\s\S])*\1|!\[\[([^\]]+)\]\]|!\[[^\]]*\]\(\s*<?([^)>\s]+)>?\s*\)/g, (all, code, wiki, link) =>
			code || !(wiki ? isNote(wiki) : !/^[a-z][a-z0-9+.-]*:/i.test(link) && /\.md(#|$)/i.test(link) && isNote(link)) ? all : "");
	}).join("\n");
}
