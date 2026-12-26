import { Progress, sleep } from "./util";

/**
 * Manim Live (https://github.com/kl012007/obsidian-manim-live) draws a scene only after a tap on Play.
 * These helpers press its button and keep a picture of each scene. They depend on its class names.
 */

const W = 160, H = 90;
/** How long an interactive scene must hold still. It never ends, because it waits for the reader. */
const STILL_MS = 1000;
const SKIPPED = "Some Manim scenes were not drawn, because you chose not to wait.";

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

function note(text: string): HTMLElement {
	const e = document.createElement("span");
	e.className = "note-exporter-missing";
	e.textContent = text;
	return e;
}

/** Leaves only the picture or note of each scene, without the player. A scene that has neither becomes a short placeholder. */
function clean(host: HTMLElement, pictures: Map<HTMLElement, HTMLElement>) {
	for (const el of scenesIn(host)) {
		const picture = pictures.get(el), stage = el.querySelector(".manim-live-stage");
		if (stage && picture instanceof HTMLCanvasElement) {
			stage.replaceChildren(picture);
			el.querySelectorAll(".manim-live-bar, .manim-live-error").forEach((e) => e.remove());
		} else el.replaceChildren(picture || note("Manim scene"));
	}
}

/** Plays every scene, one at a time, and leaves its last picture in the note in place of the player. */
export async function playManim(host: HTMLElement, maxMs: number, progress: Progress): Promise<string[]> {
	const warnings: string[] = [];
	const scenes = scenesIn(host), pictures = new Map<HTMLElement, HTMLElement>();
	const small = document.createElement("canvas");
	small.width = W;
	small.height = H;
	const ctx = small.getContext("2d", { willReadFrequently: true });
	if (!ctx) { clean(host, pictures); return warnings; }
	let skipped = progress.skippable(false);
	try {
		for (let i = 0; i < scenes.length; i++) {
			const el = scenes[i], stage = el.querySelector<HTMLElement>(".manim-live-stage"), canvas = stage?.querySelector("canvas");
			const button = el.querySelector<HTMLButtonElement>(".manim-live-button"), status = el.querySelector(".manim-live-status");
			if (!stage || !canvas || !button || !status) { warnings.push("A Manim scene could not be played. Update Note Exporter and Manim Live."); continue; }
			if (skipped) { warnings.push(SKIPPED); break; }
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
				pictures.set(el, note("This Manim scene has an error and could not be drawn."));
				warnings.push(`A Manim scene has an error: ${error.split("\n")[0].slice(0, 200)}`);
				continue;
			}
			// Skipped before anything was drawn, so there is no picture. Going on would repeat the warning.
			if (skipped && !now.drawn && !most) { warnings.push(SKIPPED); break; }
			if (late) warnings.push("A Manim scene took too long, so it was exported before it finished. You can raise “Wait for diagrams” in the settings.");
			if (!now.drawn && !most) warnings.push("A Manim scene is empty.");
			// Compare with the fullest picture, because a scene can end with only a trace left.
			pictures.set(el, now.drawn < most * 0.02 ? best : last);
		}
	} finally { progress.skippable(false); }
	// Only now, because Manim Live stops a scene when the page moves it out of view.
	clean(host, pictures);
	return warnings;
}

/** Replaces scenes that nobody has played with a placeholder. Returns whether there were any. */
export function dropUnplayedManim(host: HTMLElement): boolean {
	const scenes = scenesIn(host), pictures = new Map<HTMLElement, HTMLElement>();
	for (const el of scenes) {
		const play = el.querySelector<HTMLElement>(".manim-live-play"), canvas = el.querySelector("canvas");
		// Autoplay may have finished a scene, so keep that picture. The status is only filled in while a scene runs.
		const played = play?.style.display === "none" && !el.querySelector(".manim-live-status")?.textContent && !el.querySelector(".manim-live-error")?.textContent;
		if (played && canvas) pictures.set(el, canvas);
	}
	clean(host, pictures);
	return pictures.size < scenes.length;
}
