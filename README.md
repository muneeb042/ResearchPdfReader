# Marginalia

Read and mark up research papers on an open canvas. Papers sit on a wide desk, so you can write beside a paragraph, across two pages or anywhere around them, and every mark stays attached to its page.

## Get the app

### Windows

**[Download Marginalia for Windows](https://github.com/muneeb042/ResearchPdfReader/releases/latest/download/Marginalia-Setup.exe)** and open it. Every version is on the [Releases page](https://github.com/muneeb042/ResearchPdfReader/releases).

The installer isn't signed with a paid certificate, so Windows warns about an unknown publisher the first time. Choose **More info**, then **Run anyway**.

To update, close Marginalia, download the installer again from the same link and run it. Your papers and notes stay. The app doesn't update by itself.

To build it yourself on Windows, with [Node.js](https://nodejs.org) 24: `npm install`, then `npm run desktop:installer`. The installer lands in `release`. To publish a new version, raise `version` in `package.json` and push to `main`: once the Windows tests pass, the installer goes on the Releases page by itself.

### iPad

There are two ways, and both keep papers on the iPad.

- **From the Home Screen, free:** open the hosted copy in Safari, tap **Share**, then **Add to Home Screen**. It opens full screen and works offline.
- **As a native app:** it also keeps each paper as files you can see in the Files app. Apple only runs apps signed by an Apple account, so this needs a Mac with Xcode. Run `npm install` and `npm run ipad:prepare`, open `ios/App/App.xcodeproj`, choose your team under **Signing**, and run it on the iPad. With a free Apple account it has to be installed again every 7 days. TestFlight and the App Store need the paid Apple Developer Program. The build under Actions makes an unsigned copy for people who sign apps with other tools.

### In a browser

You need Node.js 20.19 or newer.

```sh
git clone https://github.com/muneeb042/ResearchPdfReader.git
cd ResearchPdfReader
npm install
npm run build
npm start
```

Open <http://127.0.0.1:8787> and drop a PDF on the window. To work on the code, run `npm run dev` instead and open <http://localhost:5173>.

## What it does

- **Canvas:** one page, two pages side by side or continuous, with margins on every side. Zoom, pan, fit page, fit width.
- **Pages:** take pages you don't need off the canvas, such as references or an appendix, with the × above a page or the page menu in the bottom bar. The rest close up. What you wrote on them is kept, and the same menu brings them back. The PDF itself never changes, and each workspace of a paper has its own set.
- **More on one canvas:** the add button at the top right puts other PDFs, papers from your library and pictures on the open canvas. You can also drop files on the canvas, drag a paper there from the library, or paste. A PDF starts beside the page you are reading. Drag it by its name to put it anywhere, or use its menu for left, right or below. Pictures can be moved, resized and written on. Pasted text becomes a note.
- **Marks:** pen and highlighter pen, highlight, underline and strike through text by drag, sentence, paragraph or section, shapes, arrows, notes, text boxes and formulas in LaTeX. Select, move, resize, erase, undo and redo.
- **Notes:** observations, questions, criticisms, limitations and ideas, free on the canvas or tied to a passage.
- **Themes:** Light, Paper (warm), Sage (muted green), Dusk (dark grey) and Night (nearly black), or the same as the device. The palette button at the top right switches them. Pages, notes and ink follow the theme, and photos on dark pages keep their own colours. Untick **Colour the pages too** to see pages as they were published. Exports always have the original colours.
- **Library:** folders, collections, search in titles, authors, keywords and full text, reading progress, editable details, trash.
- **Export:** a PDF with editable annotations or with everything flattened in, notes as Markdown, and a backup of the whole library. The pages of PDFs you added follow the paper's own. Removed pages are left out of the PDF and the Markdown unless you untick that.

Press `?` in the app for every keyboard shortcut.

## Where your work is kept

Everything stays on your device. There is no account and no database to run, and the original PDF is never changed.

| Version | Where |
| --- | --- |
| Windows app | In the app, and as files in **Documents, Marginalia** |
| Native iPad app | In the app, and as files in **Files, On My iPad, Marginalia** |
| Browser, or iPad Home Screen | In that browser's storage for that address |

Each paper's folder holds `paper.pdf`, your typed notes in `notes.md`, `marginalia.json` with everything else, handwriting included, and an `added` folder with the PDFs and pictures you put on its canvas. A newly installed app with an empty library fills itself from that folder. Changes you make to those files by hand are not read back.

In a browser, clearing the site's data deletes the library. Use **Back up or restore** now and then, and to move papers between devices. The apps don't sync with each other.

## Put it online

The repository is ready for Vercel: import it there as a Vite project. Visitors get their own empty library, because papers never leave the browser.

On any other host, run `npm run build` and serve the `dist` folder over HTTPS. There is no server part.

## How the code is laid out

| Folder | Holds |
| --- | --- |
| `src/model` | Types shared by everything. Annotation coordinates are PDF points from the top left of a page, so they don't depend on zoom or layout. |
| `src/canvas` | Page layout, viewport, drawing, and the controller that turns mouse, pen and touch into actions |
| `src/pdf` | Rendering, text extraction, search, metadata |
| `src/annotations` | Creating, measuring and editing marks and notes |
| `src/store` | App state, undo history, autosave |
| `src/db` | Browser database |
| `src/library`, `src/ui` | Screens and controls |
| `src/export` | PDF, Markdown and backup |
| `src/platform` | What the installed apps add: the library folder, clipboard and sharing |
| `electron`, `ios` | The Windows and iPad apps around the same code |

## Test it

```sh
npm test
```

Some tests run on real papers, which aren't kept here. To include them, put `tracemonkey.pdf` and `DeepSeek_OCR_paper.pdf` in a folder and set `PAPERS_DIR` to it. Tests are skipped for papers that are missing.

Every push also builds both apps and uses them: the Windows app on Windows, both new and installed over version 1.0.0, and the iPad app by touch on a simulated iPad (`.github/workflows/apps.yml`).

## Known limits

- Scanned papers without a text layer can be drawn and written on, but their text can't be selected or searched.
- Titles and authors are read from the PDF and are sometimes incomplete. Correct them under a paper's details.
- A PDF or picture you add to a canvas belongs to that canvas. It isn't listed in the library, and deleting the paper deletes it.
- PNG, JPEG, WebP, GIF, BMP and SVG pictures work everywhere. HEIC photos only open on Apple devices.
- Handwriting is kept as ink. It isn't turned into text or LaTeX.
- There are no accounts and no sync between devices.
