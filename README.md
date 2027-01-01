# Note Exporter

An Obsidian plugin that exports notes to PDF, HTML, PNG, Word and LaTeX, on mobile and desktop. Works with math, TikZ, Mermaid, SVG and HTML.

## Use

Open a note and tap the export icon, or choose **Export note…** in the note's menu. Files are saved in the `Exports` folder of your vault. You can choose another folder in the settings, or leave it empty to save next to the note. **Share** in the window at the end sends the file to another app.

To start a new page, put `<div class="page-break"></div>` on its own line.

## Options

- **Title and author:** use the note's `title` and `author` properties, the file name, your own name, text for just this export, or nothing.
- **Embedded notes and footnotes:** include or leave out notes shown with `![[note]]`, and footnotes.
- **Page:** A4, Letter, Legal, A5 or A3, upright or landscape. The settings also have the margin, text size and page numbers.
- **Colours:** light or dark, for PDF, PNG and HTML. Exports use your theme and CSS snippets. If a theme exports badly, turn off **Use my theme and CSS snippets** in the settings.
- **Quality:** six levels from 96 to 576 dpi, or a custom resolution and image quality. Phones and tablets lower very high resolutions to what they can handle, and tell you when they do.
- **Defaults:** in the settings, choose a preferred format and the options that exports start with. **Save as default** in the export window does the same. With **Remember choices** on, as it is at first, what you choose there is kept for next time anyway.
- **Wait for diagrams:** how long to wait for TikZ, Mermaid and other plugins to finish drawing, and for each Manim scene. It is 60 seconds at first.
- **Commands:** in the settings, hide the commands for single formats, such as **Export as PDF**, or turn them all off to keep only **Export current note…**.

## LaTeX templates

Choose a template in the export window, or type to search for one. There are three kinds:

- **Templates from journals and conferences.** Use them as downloaded: press the folder button next to **Template**, or run **Add downloaded LaTeX template**, and pick the `.zip` or `.tex` file. Your title, authors, abstract, keywords and text replace the ones in the sample paper. Tested with templates from IEEE, ACM, Elsevier, Springer, AIP, AAS, ASME, ACL, CVPR and ICLR.
- **Your own.** Run **Create LaTeX template** to get a note that you can edit. `{{content}}` is where the note goes. `{{title}}`, `{{author}}`, `{{date}}` and any note property, such as `{{course}}`, also work.
- **Pandoc templates.** See below.

If you copy files by hand, put them in the `LaTeX templates` folder, choose the `.tex` file, and keep class files (`.cls`, `.sty`) and logos next to it.

Sample papers use these note properties, all optional: `title`, `author`, `department`, `organization`, `city`, `country`, `email`, `abstract`, `keywords` and `references`. A heading called "Abstract" works too. For several authors with their own details:

```yaml
author:
  - name: First Person
    organization: First University
    city: Ankara
    country: Türkiye
  - name: Second Person
    organization: Second University
```

### PDF with a LaTeX template

Set **Make the PDF with** to **LaTeX template** in the export window. On a computer this uses your LaTeX program, such as TeX Live, MiKTeX or MacTeX.

Phones and tablets have no LaTeX program. Turn on **Online LaTeX service** to make the PDF on [latex.ytotech.com](https://latex.ytotech.com), a free service that this plugin has no connection to. It is off by default, because it sends the text and pictures of the note to that server. You can also enter the address of your own [LaTeX-on-HTTP](https://github.com/YtoTech/latex-on-http) server.

### Pandoc templates

Pandoc LaTeX templates work without Pandoc, on mobile too. Put the `.latex` or `.tex` file in the `LaTeX templates` folder, along with any files it includes with `$name()$`. Conditions, loops, partials and pipes are supported. Note properties become template variables, so `toc: true` or `documentclass: report` work as they do in Pandoc.

## Manim

Notes with [Manim Live](https://github.com/kl012007/obsidian-manim-live) scenes can be exported with a picture of each scene. Turn on **Run Manim scenes** in the settings. Every scene is then played once during the export and its last picture is used, or the last full one if the scene fades out. Interactive scenes are shown as they look before anyone touches them. The black background is replaced by the background of the page, and on a light page white text becomes dark. Scenes that set their own background keep it. To keep every scene black, turn off **Match Manim scenes to the page**. LaTeX exports keep the Python code.

This runs the code in the note, so it is off by default. Only use it with notes that you trust.

## Napkin Math

Answers from [Napkin Math](https://github.com/kl012007/obsidian-napkin-math) are exported in every format, for calc blocks and for whole-note sheets. Whole-note sheets need Napkin Math 0.1.1 or later.

## Defter

Notebooks and inserts of [Defter](https://github.com/kl012007/obsidian-tn-defter) are exported as they look there, with their paper, drawings, stickers and sticky notes. Open one and tap the export icon, or choose **Export note…** in its menu on the shelf. Export the note of a notebook to get its cover and everything in it.

- **PDF:** each page keeps its real size, and its text can be searched and copied. To print it, choose *actual size*.
- **PNG:** a picture for each page. **HTML:** all pages in one file.
- **Empty pages** are left out, unless you turn them on in the export window.
- **Look** set to **Like a note** gives the text as an ordinary note. Word and LaTeX always do that, as they are for editing.

This needs Defter 1.2.0 or later.

## SVG

SVG code with blank lines shows up as code in Obsidian. The plugin fixes this when you paste SVG and when you export. For older notes, run **Fix SVG code in this note**.

## Install

**With BRAT (easiest, and works on mobile):** install the BRAT community plugin, choose **Add beta plugin**, enter `kl012007/obsidian-note-exporter`, then turn on **Note Exporter** under Settings → Community plugins.

**By hand:** copy `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/kl012007/obsidian-note-exporter/releases/latest) to `<vault>/.obsidian/plugins/note-exporter/`.

## Important Notice

Please keep in mind this is a personal endeavour filled with some clanker-slop however any issue reported is always welcome

## Build

```
npm install
npm run build
```

## Release

Bump `version` in `manifest.json` (and add it to `versions.json`), then push to `main`. A workflow builds and publishes the release.

## License

[MIT](LICENSE)
