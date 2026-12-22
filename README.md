# Marginalia

Read, mark up and question research papers on an open canvas. Papers sit on a wide desk, so you can write beside a paragraph, across two pages or anywhere around them, and every mark stays attached to its page.

## Run it

You need [Node.js](https://nodejs.org) 20.19 or newer.

```sh
git clone https://github.com/muneeb042/ResearchPdfReader.git
cd ResearchPdfReader
npm install
npm run build
npm start
```

Open <http://127.0.0.1:8787> and drop a PDF on the window.

To work on the code, run `npm run dev` instead and open <http://localhost:5173>.

## Turn on the assistant

Everything except the assistant works without a key. Until one is set, the assistant's panel shows these steps and gives no answers.

1. Copy `.env.example` to `.env`.
2. Fill in one provider.
3. Restart the server.

| Provider | Settings |
| --- | --- |
| Anthropic | `ANTHROPIC_API_KEY`, and `AI_MODEL` if you want another model than the default |
| OpenAI | `AI_PROVIDER=openai`, `OPENAI_API_KEY`, `AI_MODEL` |
| Anything that speaks the OpenAI chat format (Ollama, vLLM, OpenRouter, Groq) | `AI_PROVIDER=openai`, `OPENAI_BASE_URL`, `AI_MODEL`, and `OPENAI_API_KEY` if it needs one |

The key stays on the server and is never sent to the browser. When you ask a question, the paper's text, whatever you attached, and your notes (only if you switch that on) go to the provider you chose.

Quotes and page references in an answer are checked against the paper. A quote that isn't on the page it names is moved to the right page or marked as not found. This catches invented quotes, not wrong reasoning, so read the passage before you rely on an answer.

## What it does

- **Canvas:** one page, two pages side by side or continuous, with margins on every side. Zoom, pan, fit page, fit width.
- **Marks:** pen and highlighter pen, highlight, underline and strike through text by drag, sentence, paragraph or section, shapes, arrows, notes, text boxes and formulas in LaTeX. Select, move, resize, erase, undo and redo.
- **Notes:** observations, questions, criticisms, limitations and ideas, free on the canvas or tied to a passage.
- **Library:** folders, collections, search in titles, authors, keywords and full text, reading progress, editable details, trash.
- **Assistant:** ask about the paper, selected passages, or a captured equation, figure or table.
- **Export:** a PDF with editable annotations or with everything flattened in, notes as Markdown, and a backup of the whole library.

Press `?` in the app for every keyboard shortcut.

## Where your work is kept

Papers and notes are saved in your browser (IndexedDB) as you work, and the original PDF is never changed. This means:

- Each browser, and each address the app is opened from, has its own library.
- Clearing the site's data deletes it. Use **Back up or restore** at the foot of the library now and then, and to move to another device.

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
| `server`, `api` | The small server that holds the key and talks to the provider (`api` is the same thing for Vercel) |

## Test it

```sh
npm test
```

Some tests run on real papers, which aren't kept here. To include them, put `tracemonkey.pdf` and `DeepSeek_OCR_paper.pdf` in a folder and set `PAPERS_DIR` to it. Tests are skipped for papers that are missing.

## Known limits

- Scanned papers without a text layer can be drawn and written on, but their text can't be selected, searched or quoted.
- Titles and authors are read from the PDF and are sometimes incomplete. Correct them under a paper's details.
- Handwriting is kept as ink. It isn't turned into text or LaTeX.
- There are no accounts and no sync between devices.
