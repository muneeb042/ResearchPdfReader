import { strFromU8, strToU8, unzip, zip, type Zippable } from 'fflate';
import { db, type StoredAsset } from '../db/database';
import type { Annotation, ChatMessage, Collection, Folder, Paper, Workspace } from '../model/types';

interface Manifest {
  format: 'paper-workspace-backup';
  /** 2 when papers have PDFs or pictures added to their canvas. */
  version: 1 | 2;
  savedAt: number;
  papers: Paper[]; texts: { paperId: string; pages: string[] }[]; folders: Folder[]; collections: Collection[];
  workspaces: Workspace[]; annotations: Annotation[]; messages: ChatMessage[];
  assets?: Omit<StoredAsset, 'data'>[];
}

/** One zip with every PDF as it was imported and all notes, for safekeeping or another device. */
export async function makeBackup(): Promise<Blob> {
  const [papers, texts, folders, collections, workspaces, annotations, messages, stored, assets] = await Promise.all([
    db.papers.toArray(), db.texts.toArray(), db.folders.toArray(), db.collections.toArray(),
    db.workspaces.toArray(), db.annotations.toArray(), db.messages.toArray(), db.files.toArray(), db.assets.toArray(),
  ]);
  const manifest: Manifest = { format: 'paper-workspace-backup', version: assets.length ? 2 : 1, savedAt: Date.now(), papers, texts, folders, collections, workspaces, annotations, messages,
    ...(assets.length ? { assets: assets.map(({ data: _bytes, ...rest }) => rest) } : {}),
  };
  const entries: Zippable = { 'library.json': strToU8(JSON.stringify(manifest)) };
  // PDFs are already compressed.
  for (const f of stored) entries[`papers/${f.paperId}.pdf`] = [new Uint8Array(f.data), { level: 0 }];
  for (const a of assets) entries[`added/${a.id}`] = [new Uint8Array(a.data), { level: 0 }];
  const data = await new Promise<Uint8Array>((resolve, reject) => zip(entries, (error, result) => (error ? reject(error) : resolve(result))));
  return new Blob([data as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
}

export interface RestoreResult { papers: number; annotations: number }

/** Adds a backup to the library. Nothing here is removed; where both have an item, the newer one stays. */
export async function restoreBackup(file: Blob): Promise<RestoreResult> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const entries = await new Promise<Record<string, Uint8Array>>((resolve, reject) => unzip(bytes, (error, result) => (error ? reject(new Error('This is not a backup made by this app.')) : resolve(result))));
  let manifest: Manifest;
  try { manifest = JSON.parse(strFromU8(entries['library.json']!)) as Manifest; } catch { throw new Error('This is not a backup made by this app.'); }
  if (manifest.format !== 'paper-workspace-backup' || !Array.isArray(manifest.papers)) throw new Error('This is not a backup made by this app.');
  if (manifest.version > 2) throw new Error('This backup comes from a newer version of the app. Update the app first.');

  const result: RestoreResult = { papers: 0, annotations: 0 };
  await db.transaction('rw', [db.papers, db.files, db.texts, db.folders, db.collections, db.workspaces, db.annotations, db.messages, db.assets], async () => {
    for (const paper of manifest.papers) {
      const pdf = entries[`papers/${paper.id}.pdf`];
      if (!pdf || (await db.papers.get(paper.id))) continue;
      await db.papers.put(paper);
      await db.files.put({ paperId: paper.id, data: pdf.slice().buffer as ArrayBuffer });
      result.papers++;
    }
    const known = new Set(await db.papers.toCollection().primaryKeys());
    const missing = async <T,>(table: { get(id: string): PromiseLike<unknown>; put(v: T): PromiseLike<unknown> }, items: T[], id: (v: T) => string) => {
      for (const item of items) if (!(await table.get(id(item)))) await table.put(item);
    };
    await missing(db.texts, manifest.texts.filter((t) => known.has(t.paperId)), (t) => t.paperId);
    await missing(db.folders, manifest.folders, (f) => f.id);
    await missing(db.collections, manifest.collections, (c) => c.id);
    await missing(db.workspaces, manifest.workspaces.filter((w) => known.has(w.paperId)), (w) => w.id);
    await missing(db.messages, manifest.messages, (m) => m.id);
    for (const a of manifest.assets ?? []) {
      const bytes = entries[`added/${a.id}`];
      if (bytes && known.has(a.paperId)) await missing(db.assets, [{ ...a, data: bytes.slice().buffer as ArrayBuffer }], (x) => x.id);
    }
    for (const a of manifest.annotations) {
      const mine = await db.annotations.get(a.id);
      if (!mine || mine.updatedAt < a.updatedAt) { await db.annotations.put(a); result.annotations++; }
    }
  });
  return result;
}
