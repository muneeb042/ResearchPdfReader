import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { samplePaper } from './setup';
import { LibraryFolder } from '../electron/folder';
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
  Object.assign(document, { addEventListener: () => {} });
  useShell({
    kind: 'desktop', folderName: 'a folder',
    list: () => folder.list(), write: (id, title, files) => folder.write(id, title, files), read: (id) => folder.read(id), remove: (id) => folder.remove(id),
  } satisfies Shell);
  useView.getState().setStage({ w: 1200, h: 800 });
  await useLibrary.getState().load();
});
afterEach(async () => {
  useShell(null);
  await rm(home, { recursive: true, force: true });
});

it('keeps each paper as ordinary files and rebuilds an empty app from them', async () => {
  await watchForFolder();
  const original = await samplePaper();
  const bytes = Buffer.from(original.slice(0));
  const [paper] = await useLibrary.getState().importFiles([new File([original], 'x.pdf', { type: 'application/pdf' })]);
  await w().openPaper(paper!.id);
  await vi.waitFor(() => expect(w().text).not.toBeNull(), { timeout: 10_000 });
  w().commit([{ id: 'n1', workspaceId: w().session!.workspace.id, type: 'note', kind: 'question', page: 1, z: 1, x: 640, y: 40, w: 190, h: 80, color: '#fff', opacity: 1, text: 'Why this ratio?', createdAt: 1, updatedAt: 1 } as never]);
  await vi.waitFor(async () => expect(await db.annotations.count()).toBe(1));
  w().goToPage(2);
  w().removePages([3, 4]);
  await flushFolder();

  const [name] = await readdir(folder.root);
  expect(name).toMatch(/^A Sample Paper on Token Pruning \(.+\)$/);
  const dir = join(folder.root, name!);
  expect((await readdir(dir)).sort()).toEqual(['marginalia.json', 'notes.md', 'paper.pdf']);
  expect((await readFile(join(dir, 'paper.pdf'))).equals(bytes)).toBe(true);

  const notes = () => readFile(join(dir, 'notes.md'), 'utf8');
  expect(await notes()).toContain('Why this ratio?');

  // Renaming keeps one folder, and the PDF isn't written again.
  await useLibrary.getState().patch(paper!.id, { title: 'Renamed' });
  await flushFolder();
  expect(await readdir(folder.root)).toEqual([name]);
  expect(await notes()).toContain('# Renamed');

  // Everything comes back into an empty app.
  await w().closePaper(paper!.id);
  await Promise.all(db.tables.map((t) => t.clear()));
  expect(await recoverFromFolder()).toBe(1);
  await useLibrary.getState().load();
  await w().openPaper(paper!.id);
  expect(w().phase.kind).toBe('open');
  expect([...w().annotations.values()]).toMatchObject([{ id: 'n1', text: 'Why this ratio?' }]);
  expect(w().layout.order).toEqual([0, 1, 2, 5]);
  await w().closePaper(paper!.id);

  if (process.env.SEED_DIR) return;
  await useLibrary.getState().destroy(paper!.id);
  await flushFolder();
  expect(await readdir(folder.root)).toEqual([]);
});

it('makes folder names that Windows accepts', () => {
  const name = folderLabel('What? A <test>: “GUI/VLM” ...', '12345678-9abc-def0');
  expect(name).not.toMatch(/[\\/:*?"<>|]/);
  expect(folderMatches(name, '12345678-9abc-def0')).toBe(true);
  expect(folderMatches(name, '99995678-9abc-def0')).toBe(false);
  expect(folderLabel('...', 'abcdefgh')).toBe('Paper (abcdefgh)');
});
