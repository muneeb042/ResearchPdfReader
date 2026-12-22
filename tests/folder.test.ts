import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { samplePaper } from './setup';
import { LibraryFolder } from '../electron/folder';
import { envFor } from '../electron/keys';
import { readConfig } from '../server/config';
import { currentView, listPapers, readNotes, readPaper, searchPapers } from '../connector/library';
import { db } from '../src/db/database';
import { folderLabel, folderMatches } from '../src/platform/naming';
import { flushFolder, recoverFromFolder, watchForFolder } from '../src/platform/folder';
import { useShell, type Shell } from '../src/platform/shell';
import { useLibrary } from '../src/store/library';
import { useView } from '../src/store/view';
import { useWorkspace } from '../src/store/workspace';

const w = () => useWorkspace.getState();
let home: string;
let folder: LibraryFolder;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'marginalia-'));
  folder = new LibraryFolder(process.env.SEED_DIR ?? join(home, 'library'), (path) => rm(path, { recursive: true }));
  vi.stubEnv('MARGINALIA_DATA', home);
  Object.assign(document, { addEventListener: () => {} });
  useShell({
    kind: 'desktop', folderName: 'a folder',
    list: () => folder.list(), write: (id, title, files) => folder.write(id, title, files), read: (id) => folder.read(id), remove: (id) => folder.remove(id),
    setCurrent: (current) => writeFile(join(home, 'state.json'), JSON.stringify({ library: folder.root, current })),
  } satisfies Shell);
  useView.getState().setStage({ w: 1200, h: 800 });
  await useLibrary.getState().load();
});
afterEach(async () => {
  useShell(null);
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

it('keeps each paper as ordinary files, lets Claude’s extension read them, and rebuilds an empty app from them', async () => {
  await watchForFolder();
  const original = await samplePaper();
  const bytes = Buffer.from(original.slice(0));
  const [paper] = await useLibrary.getState().importFiles([new File([original], 'x.pdf', { type: 'application/pdf' })]);
  await w().openPaper(paper!.id);
  await vi.waitFor(() => expect(w().text).not.toBeNull(), { timeout: 10_000 });
  w().commit([{ id: 'n1', workspaceId: w().session!.workspace.id, type: 'note', kind: 'question', page: 1, z: 1, x: 640, y: 40, w: 190, h: 80, color: '#fff', opacity: 1, text: 'Why this ratio?', createdAt: 1, updatedAt: 1 } as never]);
  await vi.waitFor(async () => expect(await db.annotations.count()).toBe(1));
  w().goToPage(2);
  await flushFolder();

  const [name] = await readdir(folder.root);
  expect(name).toMatch(/^A Sample Paper on Token Pruning \(.+\)$/);
  const dir = join(folder.root, name!);
  expect((await readdir(dir)).sort()).toEqual(['marginalia.json', 'notes.md', 'paper.pdf']);
  expect((await readFile(join(dir, 'paper.pdf'))).equals(bytes)).toBe(true);

  // The extension sees the same library.
  expect(await listPapers()).toContain('A Sample Paper on Token Pruning');
  await vi.waitFor(async () => expect(await currentView()).toContain('Page on screen: 3'));
  expect(await readPaper(undefined, 2, 2)).toMatch(/<page n="2">[\s\S]*column 1 on page 2/);
  expect(await searchPapers('column 2 on page 5')).toContain('page 5');
  expect(await readNotes()).toContain('Why this ratio?');
  await expect(readPaper('nope')).rejects.toThrow('list_papers');

  // Renaming keeps one folder, and the PDF isn't written again.
  await useLibrary.getState().patch(paper!.id, { title: 'Renamed' });
  await flushFolder();
  expect(await readdir(folder.root)).toEqual([name]);
  expect(await readNotes()).toContain('# Renamed');

  // Everything comes back into an empty app.
  await w().closePaper(paper!.id);
  await Promise.all(db.tables.map((t) => t.clear()));
  expect(await recoverFromFolder()).toBe(1);
  await useLibrary.getState().load();
  await w().openPaper(paper!.id);
  expect(w().phase.kind).toBe('open');
  expect([...w().annotations.values()]).toMatchObject([{ id: 'n1', text: 'Why this ratio?' }]);
  await w().closePaper(paper!.id);

  if (process.env.SEED_DIR) return;
  await useLibrary.getState().destroy(paper!.id);
  await flushFolder();
  expect(await readdir(folder.root)).toEqual([]);
});

it('answers Claude’s app over the extension protocol', async () => {
  await writeFile(join(home, 'state.json'), JSON.stringify({ library: home, current: null }));
  const child = execFile(process.execPath, ['--import', 'tsx', 'connector/server.ts'], { env: { ...process.env, MARGINALIA_DATA: home } });
  const ask = (id: number, method: string, params: object) => new Promise<{ result: Record<string, unknown> }>((resolve) => {
    const listen = (chunk: string) => { for (const line of chunk.split('\n')) { if (line && (JSON.parse(line) as { id: number }).id === id) { child.stdout!.off('data', listen); resolve(JSON.parse(line)); } } };
    child.stdout!.on('data', listen);
    child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  await ask(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  const tools = (await ask(2, 'tools/list', {})).result.tools as { name: string }[];
  expect(tools.map((t) => t.name)).toEqual(['list_papers', 'current_view', 'read_paper', 'search_papers', 'read_notes']);
  expect((await ask(3, 'tools/call', { name: 'list_papers', arguments: {} })).result.content).toEqual([{ type: 'text', text: 'The library is empty.' }]);
  child.kill();
});

it('makes folder names that Windows accepts', () => {
  const name = folderLabel('What? A <test>: “GUI/VLM” ...', '12345678-9abc-def0');
  expect(name).not.toMatch(/[\\/:*?"<>|]/);
  expect(folderMatches(name, '12345678-9abc-def0')).toBe(true);
  expect(folderMatches(name, '99995678-9abc-def0')).toBe(false);
  expect(folderLabel('...', 'abcdefgh')).toBe('Paper (abcdefgh)');
});

it('turns a saved key into server settings', () => {
  expect(readConfig(envFor(null))).toHaveProperty('reason');
  expect(readConfig(envFor({ provider: 'gemini', key: 'k' }))).toMatchObject({ config: { provider: 'openai', apiKey: 'k', model: 'gemini-flash-latest' } });
  expect(readConfig(envFor({ provider: 'anthropic', key: 'k' }))).toMatchObject({ config: { provider: 'anthropic', apiKey: 'k' } });
});
