# Note Exporter

An Obsidian plugin that exports notes to PDF, HTML, PNG, Word and LaTeX, on mobile and desktop. Works with math, TikZ, Mermaid, SVG and HTML.

## Use

Open a note and tap the export icon, or choose **Export note…** in the note's menu. Files are saved in the `Exports` folder of your vault.

To start a new page, put `<div class="page-break"></div>` on its own line.

## LaTeX templates

Run **Create LaTeX template** to get a note in the `LaTeX templates` folder that you can edit, or put your own `.tex` file there. Choose it when you export to LaTeX. `{{content}}` is where the note goes. `{{title}}`, `{{author}}`, `{{date}}` and any note property, such as `{{course}}`, also work. Class files and logos next to the template are included in the export.

## SVG

SVG code with blank lines shows up as code in Obsidian. The plugin fixes this when you paste SVG and when you export. For older notes, run **Fix SVG code in this note**.

## Install

Install with BRAT, or copy `main.js`, `manifest.json` and `styles.css` to `<vault>/.obsidian/plugins/note-exporter/`.

## Important Notice

Please keep in mind this is a personal endavour however any issue reported is always welcome

## Build

```
npm install
npm run build
```

## License

MIT
