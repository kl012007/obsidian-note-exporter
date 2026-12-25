import esbuild from "esbuild";
const watch = process.argv.includes("--watch");
const ctx = await esbuild.context({
	entryPoints: ["src/main.ts"], bundle: true, outfile: "main.js",
	external: ["obsidian"], format: "cjs", target: "es2018", minify: !watch, logLevel: "info",
});
if (watch) await ctx.watch(); else { await ctx.rebuild(); await ctx.dispose(); }
