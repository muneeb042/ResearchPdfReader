import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

interface Stored { paper: { id: string; title: string; authors: string[]; year: number | null; keywords: string[]; status: string; deletedAt: number | null }; text: string[] }
interface State { library: string; current: { paperId: string; page: number; selection: string } | null }

/** The most text one reply carries. Longer papers are read in parts. */
export const MAX_CHARS = 60_000;

const appData = () => process.env.MARGINALIA_DATA
  ?? join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Marginalia');

async function state(): Promise<State> {
  try { return JSON.parse(await readFile(join(appData(), 'state.json'), 'utf8')) as State; } catch {
    throw new Error('Marginalia has not been opened on this computer yet. Open it once, then try again.');
  }
}

async function all(): Promise<{ dir: string; it: Stored }[]> {
  const { library } = await state();
  const entries = await readdir(library, { withFileTypes: true }).catch(() => []);
  const found = await Promise.all(entries.filter((e) => e.isDirectory()).map(async (e) => {
    const dir = join(library, e.name);
    try {
      const it = JSON.parse(await readFile(join(dir, 'marginalia.json'), 'utf8')) as Stored;
      return it.paper.deletedAt ? null : { dir, it };
    } catch { return null; }
  }));
  return found.filter((f) => f !== null);
}

async function one(id?: string) {
  const wanted = id ?? (await state()).current?.paperId;
  if (!wanted) throw new Error('No paper is open in Marginalia. Use list_papers and pass a paper id.');
  const paper = (await all()).find((p) => p.it.paper.id === wanted);
  if (!paper) throw new Error('There is no paper with that id. Use list_papers.');
  return paper;
}

const heading = ({ paper, text }: Stored) =>
  [`Title: ${paper.title}`, paper.authors.length ? `Authors: ${paper.authors.join(', ')}` : '', paper.year ? `Year: ${paper.year}` : '', `Paper id: ${paper.id}`, `Pages: ${text.length}`].filter(Boolean).join('\n');

export async function listPapers(): Promise<string> {
  const papers = await all();
  const open = (await state()).current?.paperId;
  if (!papers.length) return 'The library is empty.';
  return papers.map(({ it: { paper, text } }) => `- ${paper.title}${paper.authors.length ? ` (${paper.authors.slice(0, 3).join(', ')}${paper.year ? `, ${paper.year}` : ''})` : ''}; ${text.length} pages; ${paper.status}; id ${paper.id}${paper.id === open ? '; open now' : ''}`).join('\n');
}

export async function currentView(): Promise<string> {
  const { current } = await state();
  if (!current) return 'No paper is open in Marginalia.';
  const { it } = await one(current.paperId);
  return `${heading(it)}\nPage on screen: ${current.page}${current.selection ? `\n\nSelected text:\n${current.selection}` : '\nNo text is selected.'}`;
}

export async function readPaper(id: string | undefined, from = 1, to?: number): Promise<string> {
  const { it } = await one(id);
  const last = Math.min(to ?? it.text.length, it.text.length);
  if (from > last) throw new Error(`This paper has ${it.text.length} pages.`);
  const parts: string[] = [];
  let size = 0;
  for (let n = from; n <= last; n++) {
    const page = `<page n="${n}">\n${it.text[n - 1] || '(no text on this page)'}\n</page>`;
    if (parts.length && size + page.length > MAX_CHARS) { parts.push(`There is more. Call again with from_page ${n}.`); break; }
    parts.push(page);
    size += page.length;
  }
  return `${heading(it)}\n\n${parts.join('\n')}`;
}

export async function searchPapers(query: string, id?: string): Promise<string> {
  const needle = query.toLowerCase().replace(/\s+/g, ' ').trim();
  const papers = id ? [await one(id)] : await all();
  const hits: string[] = [];
  for (const { it } of papers) {
    it.text.forEach((raw, i) => {
      const text = raw.replace(/\s+/g, ' ');
      const at = text.toLowerCase().indexOf(needle);
      if (at >= 0 && hits.length < 40) hits.push(`- ${it.paper.title} (id ${it.paper.id}), page ${i + 1}: …${text.slice(Math.max(0, at - 120), at + needle.length + 160)}…`);
    });
  }
  return hits.length ? hits.join('\n') : 'Nothing found.';
}

export async function readNotes(id?: string): Promise<string> {
  const { dir } = await one(id);
  return readFile(join(dir, 'notes.md'), 'utf8');
}
