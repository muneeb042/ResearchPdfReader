import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { samplePaper } from './setup';
import { db } from '../src/db/database';
import { makeBackup, restoreBackup } from '../src/export/backup';
import { selectPapers, useLibrary } from '../src/store/library';
import { useUi } from '../src/store/ui';

const s = () => useLibrary.getState();
const file = async (pages: number) => new File([await samplePaper(pages)], `sample-${pages}.pdf`, { type: 'application/pdf' });

beforeEach(async () => { await s().load(); s().setView({ kind: 'all' }); });
afterEach(async () => { await Promise.all(db.tables.map((t) => t.clear())); useLibrary.setState({ papers: [], folders: [], collections: [], query: '' }); });

describe('library', () => {
  it('imports once, even when the same file is chosen again', async () => {
    const f = await file(2);
    const [a] = await s().importFiles([f]);
    const [b] = await s().importFiles([f]);
    expect(b!.id).toBe(a!.id);
    expect(s().papers).toHaveLength(1);
  });
  it('explains a damaged file and keeps going with the rest', async () => {
    const added = await s().importFiles([new File(['not a pdf'], 'bad.pdf', { type: 'application/pdf' }), await file(2)]);
    expect(added).toHaveLength(1);
    expect(useUi.getState().toasts.some((t) => t.text.includes('damaged'))).toBe(true);
  });
  it('searches titles, authors, keywords and full text', async () => {
    const [p] = await s().importFiles([await file(3)]);
    await s().patch(p!.id, { keywords: ['vision'] });
    for (const q of ['token pruning', 'sample ben', 'vision']) { s().setQuery(q); expect(selectPapers(s())).toHaveLength(1); }
    s().setQuery('column 2 on page 3');
    await expect.poll(() => selectPapers(s()).length).toBe(1);
    s().setQuery('zebra');
    await new Promise((r) => { setTimeout(r, 300); });
    expect(selectPapers(s())).toHaveLength(0);
  });
  it('files papers in nested folders and collections, and frees them when those go', async () => {
    const [p] = await s().importFiles([await file(2)]);
    await s().addFolder('Thesis', null);
    const parent = s().folders[0]!;
    await s().addFolder('Pruning', parent.id);
    const child = s().folders[1]!;
    await s().addCollection('To cite');
    await s().patch(p!.id, { folderId: child.id, collectionIds: [s().collections[0]!.id] });
    s().setView({ kind: 'folder', id: parent.id });
    expect(selectPapers(s())).toHaveLength(1);
    await s().removeFolder(child);
    expect(s().papers[0]!.folderId).toBe(parent.id);
    await s().removeCollection(s().collections[0]!.id);
    expect(s().papers[0]!.collectionIds).toEqual([]);
  });
  it('restores from the trash, and deletes everything of a paper for good', async () => {
    const [p] = await s().importFiles([await file(2)]);
    await s().trash(p!.id);
    expect(selectPapers(s())).toHaveLength(0);
    await s().restore(p!.id);
    expect(selectPapers(s())).toHaveLength(1);
    await s().destroy(p!.id);
    expect(await db.files.count() + await db.workspaces.count() + await db.texts.count()).toBe(0);
  });
  it('round-trips a backup into an empty browser and never overwrites newer notes', async () => {
    const [p] = await s().importFiles([await file(2)]);
    const workspace = (await db.workspaces.toArray())[0]!;
    const note = { id: 'n', workspaceId: workspace.id, type: 'text', page: 0, text: 'old', updatedAt: 5 } as never;
    await db.annotations.put(note);
    const backup = await makeBackup();
    const original = Buffer.from((await db.files.get(p!.id))!.data);
    await db.annotations.put({ ...(note as object), text: 'newer', updatedAt: 9 } as never);
    await restoreBackup(backup);
    expect(await db.annotations.get('n')).toMatchObject({ text: 'newer' });
    await Promise.all(db.tables.map((t) => t.clear()));
    expect(await restoreBackup(backup)).toEqual({ papers: 1, annotations: 1 });
    expect(Buffer.from((await db.files.get(p!.id))!.data).equals(original)).toBe(true);
    await expect(restoreBackup(new Blob(['nope']))).rejects.toThrow('not a backup');
  });
});
