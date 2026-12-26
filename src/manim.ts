import { Progress, sleep } from "./util";

/**
 * Manim Live (https://github.com/kl012007/obsidian-manim-live) draws a scene only after a tap on Play.
 * These helpers press its button and keep a picture of each scene. They depend on its class names.
 */

const W = 160, H = 90;
/** How long an interactive scene must hold still. It never ends, because it waits for the reader. */
const STILL_MS = 1000;

const scenesIn = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLElement>(".manim-live"));

/** Shrinks the canvas to see how much is drawn on it, and whether it changed. */
function look(canvas: HTMLCanvasElement, small: CanvasRenderingContext2D): { drawn: number; print: number } {
	small.clearRect(0, 0, W, H);
	small.drawImage(canvas, 0, 0, W, H);
	const d = small.getImageData(0, 0, W, H).data;
	let drawn = 0, print = 0;
	for (let i = 0; i < d.length; i += 4) {
		// Whatever differs from the corner is not background.
		const diff = Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) + Math.abs(d[i + 3] - d[3]);
		if (diff > 24) drawn += diff;
		print = (Math.imul(print, 31) + d[i] + d[i + 1] * 3 + d[i + 2] * 7 + d[i + 3] * 11) | 0;
	}
	return { drawn, print };
}

/** Whether a scene has Manim's own black background. The edges tell, because drawings rarely cover most of them. */
function onBlack(d: Uint8ClampedArray, w: number, h: number): boolean {
	let black = 0, all = 0;
	const count = (x: number, y: number) => { const i = (y * w + x) * 4; all++; if (Math.max(d[i], d[i + 1], d[i + 2]) < 12) black++; };
	for (let x = 0; x < w; x++) { count(x, 0); count(x, h - 1); }
	for (let y = 0; y < h; y++) { count(0, y); count(w - 1, y); }
	return black > all / 2;
}

/**
 * Makes the black background of a picture see-through, so the page shows behind it.
 * With `ink`, for light pages, white is drawn in that colour instead, and colours too bright for a light page are darkened.
 */
function clearBlack(canvas: HTMLCanvasElement, ink: number[] | null): boolean {
	const w = canvas.width, h = canvas.height, ctx = canvas.getContext("2d")!;
	const image = ctx.getImageData(0, 0, w, h), d = image.data;
	if (!onBlack(d, w, h)) return false;
	for (let i = 0; i < d.length; i += 4) {
		const max = Math.max(d[i], d[i + 1], d[i + 2]);
		d[i + 3] = max;
		if (!max) continue;
		// The colour that, drawn this see-through on black, gives what was there.
		const r = d[i] / max, g = d[i + 1] / max, b = d[i + 2] / max;
		if (!ink) { d[i] = r * 255; d[i + 1] = g * 255; d[i + 2] = b * 255; continue; }
		// The part that is white becomes ink. What is left is a pure hue.
		const white = Math.min(r, g, b), R = r - white + white * ink[0] / 255, G = g - white + white * ink[1] / 255, B = b - white + white * ink[2] / 255;
		const light = 0.2126 * R ** 2.2 + 0.7152 * G ** 2.2 + 0.0722 * B ** 2.2;
		const dim = light > 0.3 ? (0.3 / light) ** (1 / 2.2) : 1;
		d[i] = R * dim * 255;
		d[i + 1] = G * dim * 255;
		d[i + 2] = B * dim * 255;
	}
	ctx.putImageData(image, 0, 0);
	return true;
}

/** How to fit scenes to the page: null keeps them black, and `ink` is the text colour of a light page. */
export type SceneLook = { ink: number[] | null } | null;

/** Plays every scene, one at a time, and leaves its last picture in the note in place of the player. */
export async function playManim(host: HTMLElement, maxMs: number, fit: SceneLook, progress: Progress): Promise<string[]> {
	const warnings: string[] = [];
	const scenes = scenesIn(host), pictures = new Map<HTMLElement, HTMLElement>();
	const small = document.createElement("canvas");
	small.width = W;
	small.height = H;
	const ctx = small.getContext("2d", { willReadFrequently: true });
	if (!ctx) return warnings;
	let skipped = progress.skippable(false);
	try {
		for (let i = 0; i < scenes.length; i++) {
			const el = scenes[i], stage = el.querySelector<HTMLElement>(".manim-live-stage"), canvas = stage?.querySelector("canvas");
			const button = el.querySelector<HTMLButtonElement>(".manim-live-button"), status = el.querySelector(".manim-live-status");
			if (!stage || !canvas || !button || !status) { warnings.push("A Manim scene could not be played. Update Note Exporter and Manim Live."); continue; }
			if (skipped) { warnings.push("Some Manim scenes were not drawn, because you chose not to wait."); break; }
			// The status is only filled in while a scene runs.
			const running = () => !!status.textContent;
			const last = document.createElement("canvas"), best = document.createElement("canvas");
			let most = 0;
			const keep = (to: HTMLCanvasElement) => {
				if (to.width !== canvas.width || to.height !== canvas.height) { to.width = canvas.width; to.height = canvas.height; }
				const c = to.getContext("2d")!;
				// The picture can be see-through, with the background coming from the page.
				c.fillStyle = getComputedStyle(stage).backgroundColor;
				c.fillRect(0, 0, to.width, to.height);
				c.drawImage(canvas, 0, 0);
			};
			let now = look(canvas, ctx);
			// Autoplay may be playing this scene already. If it only started it, the picture is unfinished, so play it again.
			if (!running()) button.click();
			const start = Date.now();
			let changed = start, late = false;
			while (running()) {
				progress.check();
				const waited = Date.now() - start;
				if (progress.skippable(waited > 4000)) { skipped = true; break; }
				if (waited > maxMs) { late = true; break; }
				progress.set(`Playing Manim scene ${i + 1} of ${scenes.length}… (${Math.round(waited / 1000)} s)`);
				await sleep(50);
				const next = look(canvas, ctx);
				if (next.print !== now.print) changed = Date.now();
				now = next;
				// For a scene that fades out: the latest picture that was still about as full as the fullest one.
				if (now.drawn && now.drawn >= most * 0.9) { most = Math.max(most, now.drawn); keep(best); }
				if (stage.classList.contains("is-interactive") && now.drawn && Date.now() - changed > STILL_MS) break;
			}
			now = look(canvas, ctx);
			keep(last);
			if (running()) button.click();
			progress.skippable(false);
			const error = el.querySelector(".manim-live-error")?.textContent?.trim();
			if (error) {
				const note = document.createElement("span");
				note.className = "note-exporter-missing";
				note.textContent = "This Manim scene has an error and could not be drawn.";
				pictures.set(el, note);
				warnings.push(`A Manim scene has an error: ${error.split("\n")[0].slice(0, 200)}`);
				continue;
			}
			if (late) warnings.push("A Manim scene took too long, so it was exported before it finished. You can raise “Wait for diagrams” in the settings.");
			if (!now.drawn && !most) warnings.push("A Manim scene is empty.");
			// Compare with the fullest picture, because a scene can end with only a trace left.
			pictures.set(el, now.drawn < most * 0.02 ? best : last);
		}
	} finally { progress.skippable(false); }
	// Only now, because Manim Live stops a scene when the page moves it out of view.
	pictures.forEach((picture, el) => {
		const stage = el.querySelector<HTMLElement>(".manim-live-stage")!;
		if (picture instanceof HTMLCanvasElement) {
			if (fit && clearBlack(picture, fit.ink)) stage.style.background = "transparent";
			// Without this, a strip of the stage shows below the picture.
			stage.style.lineHeight = "0";
			stage.replaceChildren(picture);
		}
		else stage.replaceWith(picture);
		el.querySelectorAll(".manim-live-bar, .manim-live-error").forEach((e) => e.remove());
	});
	return warnings;
}

/** Whether the note has scenes that nobody has played. */
export const hasUnplayedManim = (host: HTMLElement) => scenesIn(host).some((e) => {
	const play = e.querySelector<HTMLElement>(".manim-live-play");
	return !!play && play.style.display !== "none";
});
