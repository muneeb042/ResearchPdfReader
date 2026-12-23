# Marginalia

Read, mark up and question research papers on an open canvas. Papers sit on a wide desk, so you can write beside a paragraph, across two pages or anywhere around them, and every mark stays attached to its page.

## Get the app

### Windows

**[Download Marginalia for Windows](https://github.com/muneeb042/ResearchPdfReader/releases/latest/download/Marginalia-Setup.exe)** and open it. Every version is on the [Releases page](https://github.com/muneeb042/ResearchPdfReader/releases).

The installer isn't signed with a paid certificate, so Windows warns about an unknown publisher the first time. Choose **More info**, then **Run anyway**.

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

## Ask Claude or Gemini

### With your normal sign-in

Your Claude or Gemini plan works only in Anthropic's and Google's own apps. [Sign in with Claude](https://support.claude.com/en/articles/19079089-use-your-claude-account-to-sign-in-to-other-apps) tells another app who you are, but doesn't let it use your plan or run Claude for you. So Marginalia hands the question over instead:

1. Choose **in my Claude** or **in my Gemini**, and ask. Your question, the passage you selected and the paper's text are copied, and Claude or Gemini opens.
2. Paste it there and copy the answer.
3. Back in Marginalia, choose **Paste the answer**. Quotes and page numbers are checked against the paper, and the conversation is kept with it.

In the Windows app you can also choose **Let Claude open my papers**. It adds an extension to [Claude's Windows app](https://claude.ai/download), so Claude reads the paper, your selection and your notes by itself and nothing has to be pasted there. The extension can only read. Gemini's own app has no such way in outside the US yet.

### In the panel, with a key

Choose **here, with an API key**. This is billed apart from a Claude or Gemini plan, though Google has a free tier, on which it may use what you send to improve its products.

- **Windows app:** paste the key in the panel. Windows encrypts it, and it never leaves your computer except to reach the provider.
- **Browser version:** copy `.env.example` to `.env`, fill in one provider, and restart the server.

| Provider | Settings |
| --- | --- |
| Anthropic | `ANTHROPIC_API_KEY`, and `AI_MODEL` if you want another model than the default |
| OpenAI | `AI_PROVIDER=openai`, `OPENAI_API_KEY`, `AI_MODEL` |
| Anything that speaks the OpenAI chat format (Gemini, Ollama, vLLM, OpenRouter, Groq) | `AI_PROVIDER=openai`, `OPENAI_BASE_URL`, `AI_MODEL`, and `OPENAI_API_KEY` if it needs one |

The key stays on the server and is never sent to the browser. The paper's text, whatever you attached, and your notes (only if you switch that on) go to the provider you chose.

A quote that isn't on the page it names is moved to the right page or marked as not found. This catches invented quotes, not wrong reasoning, so read the passage before you rely on an answer.

## What it does

- **Canvas:** one page, two pages side by side or continuous, with margins on every side. Zoom, pan, fit page, fit width.
- **Marks:** pen and highlighter pen, highlight, underline and strike through text by drag, sentence, paragraph or section, shapes, arrows, notes, text boxes and formulas in LaTeX. Select, move, resize, erase, undo and redo.
- **Notes:** observations, questions, criticisms, limitations and ideas, free on the canvas or tied to a passage.
- **Library:** folders, collections, search in titles, authors, keywords and full text, reading progress, editable details, trash.
- **Assistant:** ask about the paper, selected passages, or a captured equation, figure or table.
- **Export:** a PDF with editable annotations or with everything flattened in, notes as Markdown, and a backup of the whole library.

Press `?` in the app for every keyboard shortcut.

## Where your work is kept

Everything stays on your device. There is no account and no database to run, and the original PDF is never changed.

| Version | Where |
| --- | --- |
| Windows app | In the app, and as files in **Documents, Marginalia** |
| Native iPad app | In the app, and as files in **Files, On My iPad, Marginalia** |
| Browser, or iPad Home Screen | In that browser's storage for that address |

Each paper's folder holds `paper.pdf`, your typed notes in `notes.md`, and `marginalia.json` with everything else, handwriting included. A newly installed app with an empty library fills itself from that folder. Changes you make to those files by hand are not read back.

In a browser, clearing the site's data deletes the library. Use **Back up or restore** now and then, and to move papers between devices. The apps don't sync with each other.

## Put it online

The repository is ready for Vercel: import it there as a Vite project. Visitors get their own empty library, because papers never leave the browser. If you add a key, also set `ACCESS_CODE`. The assistant refuses to run on Vercel without it, so strangers can't spend your credit.

On any other host, run `npm run build` and `npm start` with `HOST=0.0.0.0`, and put HTTPS in front. Set `ACCESS_CODE` there too.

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
| `src/ai` | Assistant panel, choice of context, citation checks |
| `src/export` | PDF, Markdown and backup |
| `src/platform` | What the installed apps add: the library folder, clipboard and sharing |
| `electron`, `ios` | The Windows and iPad apps around the same code |
| `connector` | The extension that lets Claude's desktop app read the library |
| `server`, `api` | The small server that holds the key and talks to the provider (`api` is the same thing for Vercel) |

## Test it

```sh
npm test
```

Some tests run on real papers, which aren't kept here. To include them, put `tracemonkey.pdf` and `DeepSeek_OCR_paper.pdf` in a folder and set `PAPERS_DIR` to it. Tests are skipped for papers that are missing.

Every push also builds both apps and uses them: the Windows app on Windows, and the iPad app by touch on a simulated iPad (`.github/workflows/apps.yml`).

## Known limits

- Scanned papers without a text layer can be drawn and written on, but their text can't be selected, searched or quoted.
- Titles and authors are read from the PDF and are sometimes incomplete. Correct them under a paper's details.
- Handwriting is kept as ink. It isn't turned into text or LaTeX.
- There are no accounts and no sync between devices.
