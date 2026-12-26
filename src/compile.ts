import { Platform, requestUrl } from "obsidian";
import { Cancelled, Progress, bufToBase64, sleep } from "./util";
import type { ZipEntry } from "./zip";

export interface Compiled { pdf: Uint8Array; pages?: number; warnings: string[] }
interface Program { path: string; kind: "pdflatex" | "xelatex" | "lualatex" | "tectonic" }
type Kind = Program["kind"];

const RUN_MS = 180000;
const KINDS: Kind[] = ["pdflatex", "xelatex", "lualatex", "tectonic"];
// Only on a computer. Phones and tablets have no Node, so this must not be a normal import.
const node = <T>(name: string) => (window as unknown as { require(n: string): T }).require(name);

/** The LaTeX program that the document asks for. */
function wanted(tex: string): Kind {
	const magic = /^%\s*!\s*TeX\s+(?:TS-)?program\s*=\s*(\w+)/im.exec(tex)?.[1].toLowerCase();
	if (magic === "xelatex" || magic === "lualatex" || magic === "pdflatex") return magic;
	const src = tex.replace(/(^|[^\\])%.*$/gm, "$1");
	if (/\\ifPDFTeX|\\ifpdftex|\\ifxetex|\\ifXeTeX|\\iftutex/i.test(src)) return "pdflatex";
	if (/\\usepackage(?:\[[^\]]*\])?\{[^}]*\b(luacode|luatexja)/.test(src)) return "lualatex";
	return /\\usepackage(?:\[[^\]]*\])?\{[^}]*\b(fontspec|unicode-math|xeCJK|polyglossia)\b/.test(src) ? "xelatex" : "pdflatex";
}

let known: Program[] | null = null;
/** LaTeX programs on this computer. Obsidian often starts without the PATH of the terminal, so the usual folders are tried too. */
export function findLatex(again = false): Program[] {
	if (!Platform.isDesktopApp) return [];
	if (known && !again) return known;
	try {
		const fs = node<typeof import("fs")>("fs"), os = node<typeof import("os")>("os"), path = node<typeof import("path")>("path");
		const home = os.homedir(), win = process.platform === "win32";
		const list = (d: string) => { try { return fs.readdirSync(d).map((n) => path.join(d, n)); } catch { return []; } };
		const below = (d: string, ...rest: string[]) => list(d).reverse().map((x) => path.join(x, ...rest));
		const dirs = (process.env.PATH || "").split(path.delimiter).concat(win ? [
			path.join(home, "AppData/Local/Programs/MiKTeX/miktex/bin/x64"), "C:/Program Files/MiKTeX/miktex/bin/x64", path.join(home, "AppData/Roaming/TinyTeX/bin/windows"),
			...below("C:/texlive", "bin/windows"), ...below("C:/texlive", "bin/win32"), path.join(home, "scoop/shims"), path.join(home, ".cargo/bin"),
		] : [
			"/Library/TeX/texbin", "/usr/texbin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", path.join(home, ".local/bin"), path.join(home, "bin"), path.join(home, ".cargo/bin"),
			...list(path.join(home, "Library/TinyTeX/bin")), ...list(path.join(home, ".TinyTeX/bin")), ...list("/usr/local/texlive").reverse().flatMap((d) => list(path.join(d, "bin"))),
		]);
		known = [];
		for (const kind of KINDS) {
			const at = dirs.filter(Boolean).map((d) => path.join(d, kind + (win ? ".exe" : ""))).find((f) => { try { return fs.statSync(f).isFile(); } catch { return false; } });
			if (at) known.push({ path: at, kind });
		}
	} catch { known = []; }
	return known;
}

/** Turns LaTeX into a PDF, with the program on this computer or, if the user allows it, an online service. The first file is the main one. */
export async function compile(files: ZipEntry[], online: string, progress: Progress): Promise<Compiled> {
	const tex = files[0].data as string, kind = wanted(tex), programs = findLatex(true);
	const program = programs.find((p) => p.kind === kind) || programs[programs.length - 1];
	if (!program && !online) throw new Error(Platform.isDesktopApp
		? "A PDF with a LaTeX template needs a LaTeX program, such as TeX Live, MiKTeX or MacTeX, and none was found. You can also turn on “Online LaTeX service” in the settings of Note Exporter."
		: "A PDF with a LaTeX template needs a LaTeX program, which this device doesn't have. Turn on “Online LaTeX service” to make the PDF there.");
	if (program) {
		try { return await compileHere(program, files, progress); }
		catch (e) {
			// Usually a package that is not installed, which the service has.
			if (e instanceof Cancelled || !online) throw e;
		}
	}
	return compileOnline(online, kind, files, progress);
}

async function compileHere(program: Program, files: ZipEntry[], progress: Progress): Promise<Compiled> {
	const fs = node<typeof import("fs")>("fs"), os = node<typeof import("os")>("os"), path = node<typeof import("path")>("path");
	const { spawn } = node<typeof import("child_process")>("child_process");
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "note-exporter-"));
	const read = (name: string) => { try { return fs.readFileSync(path.join(dir, name)); } catch { return null; } };
	const until = Date.now() + RUN_MS;
	const run = (cmd: string, args: string[]) => new Promise<void>((done, fail) => {
		// Long lines keep error messages in one piece.
		const env = { ...process.env, PATH: path.dirname(program.path) + path.delimiter + (process.env.PATH || ""), max_print_line: "1000" };
		const child = spawn(cmd, args, { cwd: dir, env, stdio: "ignore", windowsHide: true });
		const stop = (e: Error) => { window.clearInterval(timer); child.kill(); fail(e); };
		const timer = window.setInterval(() => {
			try { progress.check(); } catch (e) { stop(e as Error); return; }
			if (Date.now() > until) stop(new Error("LaTeX took too long and was stopped."));
		}, 200);
		child.on("error", (e: Error) => stop(new Error(`LaTeX could not be started: ${e.message}`)));
		child.on("close", () => { window.clearInterval(timer); done(); });
	});
	try {
		for (const f of files) {
			const to = path.join(dir, f.name);
			if (!to.startsWith(dir + path.sep)) continue;
			fs.mkdirSync(path.dirname(to), { recursive: true });
			fs.writeFileSync(to, f.data);
		}
		if (program.kind === "tectonic") {
			progress.set("Making the PDF with LaTeX…");
			await run(program.path, ["-X", "compile", "--untrusted", "--keep-logs", "main.tex"]);
		} else {
			// Page numbers and references settle after a few runs.
			const state = () => ["main.aux", "main.toc", "main.out"].map((n) => read(n)?.toString("latin1") || "").join("\0");
			for (let i = 1, before = ""; i <= 4; i++) {
				progress.set(`Making the PDF with LaTeX… (${i})`);
				await run(program.path, ["-interaction=nonstopmode", "-no-shell-escape", "main.tex"]);
				if (!read("main.pdf")) break;
				if (i === 1 && files.some((f) => /\.bib$/i.test(f.name))) {
					const biber = !!read("main.bcf"), tool = path.join(path.dirname(program.path), (biber ? "biber" : "bibtex") + (process.platform === "win32" ? ".exe" : ""));
					if (fs.existsSync(tool)) await run(tool, ["main"]);
				}
				const now = state();
				if (now === before) break;
				before = now;
			}
		}
		const pdf = read("main.pdf"), log = read("main.log")?.toString("utf8") || "";
		if (!pdf?.length) throw new Error(explain(log));
		return { pdf: new Uint8Array(pdf), pages: Number(/Output written on .*?\((\d+) pages?/.exec(log)?.[1]) || undefined, warnings: problems(log) };
	} finally {
		// Windows can hold on to the files for a moment after the program was stopped.
		try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* a temporary folder */ }
	}
}

/** Uses the API of LaTeX-on-HTTP (https://github.com/YtoTech/latex-on-http). */
async function compileOnline(address: string, kind: Kind, files: ZipEntry[], progress: Progress): Promise<Compiled> {
	const host = address.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
	progress.set(`Making the PDF on ${host}…`);
	const resources = files.map((f, i) => (i === 0 ? { main: true, path: "main.tex", content: f.data } : { path: f.name, file: bufToBase64(typeof f.data === "string" ? new TextEncoder().encode(f.data) : f.data) }));
	const request = requestUrl({ url: address.replace(/\/+$/, "") + "/builds/sync", method: "POST", contentType: "application/json", body: JSON.stringify({ compiler: kind, resources }), throw: false });
	let r: Awaited<typeof request> | null = null, failed: unknown = null;
	request.then((x) => { r = x; }, (e) => { failed = e || new Error(); });
	for (const until = Date.now() + RUN_MS; !r && !failed; await sleep(100)) {
		progress.check();
		if (Date.now() > until) throw new Error(`${host} took too long to answer.`);
	}
	if (!r) throw new Error(`${host} could not be reached. Check your internet connection.`);
	const { status, arrayBuffer, text } = r as Awaited<typeof request>;
	const pdf = new Uint8Array(arrayBuffer);
	if (status < 300 && pdf[0] === 0x25 && pdf[1] === 0x50) return { pdf, warnings: [] };
	if (status === 413) throw new Error(`The note and its pictures are too large for ${host}.`);
	if (status === 429) throw new Error(`${host} is limiting how many PDFs you can make. Try again later.`);
	let answer: { logs?: string; log_files?: Record<string, string>; error?: string } = {};
	try { answer = JSON.parse(text); } catch { /* not from the service itself */ }
	const log = answer.log_files?.["main.log"] || answer.logs || "";
	throw new Error(log ? explain(log) : `${host} could not make the PDF (${answer.error || status}).`);
}

/** The first errors in a LaTeX log. */
function errorsIn(log: string): string[] {
	const out: string[] = [];
	for (const m of log.matchAll(/^(?:! |[^\s:]+\.\w+:\d+: )(.+)$/gm)) if (!/^\s*==>|^Emergency stop/.test(m[1]) && !out.includes(m[1])) out.push(m[1].trim());
	return out;
}
const problems = (log: string) => errorsIn(log).slice(0, 3).map((e) => `LaTeX reported a problem, so check the PDF: ${e}`);

function explain(log: string): string {
	const missing = /File `([^']+)' not found/.exec(log)?.[1];
	if (missing) return `LaTeX needs the file ${missing}. ${/\.(sty|cls|def|clo)$/.test(missing) ? "Install the package it belongs to, or put the file next to the template." : "Put it next to the template."}`;
	return `LaTeX could not make the PDF: ${errorsIn(log)[0] || "it stopped without saying why."}`;
}
