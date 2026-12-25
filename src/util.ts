export const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

/** Resolves on the next frame, or after 100 ms if the app is in the background. */
export const nextFrame = () =>
	new Promise<void>((r) => {
		const t = window.setTimeout(r, 100);
		requestAnimationFrame(() => { window.clearTimeout(t); r(); });
	});

export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
	return new Promise((res, rej) => {
		const t = window.setTimeout(() => rej(new Error(`${what} timed out`)), ms);
		p.then((v) => { window.clearTimeout(t); res(v); }, (e) => { window.clearTimeout(t); rej(e); });
	});
}

export function bufToBase64(buf: ArrayBuffer | Uint8Array): string {
	const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
	let s = "";
	for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...Array.from(b.subarray(i, i + 0x8000)));
	return btoa(s);
}

export function base64ToBytes(s: string): Uint8Array {
	const bin = atob(s);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

export const dataUrlToBytes = (u: string) => base64ToBytes(u.slice(u.indexOf(",") + 1));

const MIME: Record<string, string> = {
	png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
	bmp: "image/bmp", avif: "image/avif", heic: "image/heic", woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", otf: "font/otf",
};
export const mimeFor = (path: string) => MIME[(path.split(/[?#]/)[0].split(".").pop() || "").toLowerCase()] || "";

export function escapeHtml(s: string): string {
	return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Characters that XML 1.0 forbids; one of them makes a whole page fail to draw. */
export const stripControl = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");

export class Cancelled extends Error {
	constructor() { super("Export cancelled"); }
}

export interface Progress {
	set(message: string): void;
	/** Throws Cancelled if the user pressed Cancel. */
	check(): void;
	/** Shows a button to stop waiting while true. Returns true once the user has pressed it. */
	skippable(on: boolean): boolean;
}
