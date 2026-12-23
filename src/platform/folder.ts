import { db, type StoredAsset } from '../db/database';
import { settings } from '../db/repository';
import type { Annotation, ChatMessage, Collection, Folder, Id, Paper, Workspace } from '../model/types';
import { exportMarkdown } from '../export/markdown';
import { useLibrary } from '../store/library';
import { useUi } from '../store/ui';
import { useWorkspace } from '../store/workspace';
import { addedLabel } from './naming';
import { shell } from './shell';

/** Everything about one paper, so its folder alone is enough to get it back. */
export interface PaperRecord {
  format: 'marginalia-paper'; version: 1;
  paper: Paper; text: string[]; workspaces: Workspace[]; annotations: Annotation[]; messages: ChatMessage[];
  folder?: Folder; collections: Collection[];
  /** PDFs and pictures added to its canvases. `file` is their name in the folder. */
  assets?: (Omit<StoredAsset, 'data'> & { file: string })[];
}

const WAIT = 1500;
const waiting = new Set<Id>();
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> = Promise.resolve();
let onDisk = new Set<Id>();
/** Added files known to be in each paper's folder. */
const written = new Map<Id, Set<Id>>();
let warned = false;

export async function describePaper(id: Id): Promise<{ record: PaperRecord; notes: string } | null> {
  const paper = await db.papers.get(id);
  if (!paper) return null;
  const workspaces = await db.workspaces.where({ paperId: id }).sortBy('createdAt');
  const ids = workspaces.map((w) => w.id);
  const [text, annotations, messages, folder, collections] = await Promise.all([
    db.texts.get(id), db.annotations.where('workspaceId').anyOf(ids).toArray(), db.messages.where('workspaceId').anyOf(ids).sortBy('createdAt'),
    paper.folderId ? db.folders.get(paper.folderId) : undefined, db.collections.bulkGet(paper.collectionIds),
  ]);
  const notes = workspaces.map((w) => exportMarkdown({
    paper: workspaces.length > 1 ? { ...paper, title: `${paper.title} (${w.name})` } : paper, workspace: w.name, text: null, added: w.added,
    annotations: annotations.filter((a) => a.workspaceId === w.id),
  })).join('\n');
  const used = new Set([...workspaces.flatMap((w) => (w.added ?? []).map((d) => d.id)), ...annotations.flatMap((a) => (a.type === 'image' ? [a.asset] : []))]);
  const assets = (await db.assets.bulkGet([...used])).flatMap((a) => {
    if (!a) return [];
    const { data: _bytes, ...rest } = a;
    return [{ ...rest, file: addedLabel(a.name, a.id, a.type) }];
  });
  return {
    notes,
    record: { format: 'marginalia-paper', version: 1, paper, text: text?.pages ?? [], workspaces, annotations, messages, ...(folder ? { folder } : {}), ...(assets.length ? { assets } : {}), collections: collections.filter((c) => c !== undefined) },
  };
}

async function writeAll(ids: Id[]) {
  const s = shell();
  if (!s) return;
  for (const id of ids) {
    try {
      const it = await describePaper(id);
      if (!it) continue;
      const pdf = onDisk.has(id) ? undefined : (await db.files.get(id))?.data;
      const own = it.record.assets ?? [];
      const fresh = own.filter((a) => !written.get(id)?.has(a.id));
      const files = await Promise.all(fresh.map(async (a) => ({ name: a.file, data: (await db.assets.get(a.id))!.data })));
      await s.write(id, it.record.paper.title, { added: { keep: own.map((a) => a.file), files }, record: JSON.stringify(it.record), notes: it.notes, ...(pdf ? { pdf } : {}) });
      onDisk.add(id);
      // Files no longer used were deleted there, so they are written again if undo brings them back.
      written.set(id, new Set(own.map((a) => a.id)));
    } catch (error) {
      console.error(error);
      if (!warned) useUi.getState().toast('The copy in your library folder could not be updated. Your work is still saved in the app.', { tone: 'error' });
      warned = true;
    }
  }
}

const mark = (id: Id) => { waiting.add(id); clearTimeout(timer); timer = setTimeout(() => void flushFolder(), WAIT); };

/** Writes what has changed since the last time. */
export function flushFolder(): Promise<void> {
  clearTimeout(timer);
  const ids = [...waiting];
  waiting.clear();
  if (ids.length) running = running.then(() => writeAll(ids));
  return running;
}

/** Fills an empty app from the library folder, for example after reinstalling. */
export async function recoverFromFolder(): Promise<number> {
  const s = shell();
  if (!s) return 0;
  const ids = await s.list().catch(() => []);
  onDisk = new Set(ids);
  if (!ids.length || (await db.papers.count())) return 0;
  let count = 0;
  for (const id of ids) {
    try {
      const files = await s.read(id);
      if (!files) continue;
      const r = JSON.parse(files.record) as PaperRecord;
      if (r.format !== 'marginalia-paper' || r.version !== 1 || r.paper.id !== id) continue;
      await db.transaction('rw', db.tables, async () => {
        await db.papers.put(r.paper);
        await db.files.put({ paperId: id, data: files.pdf });
        await db.texts.put({ paperId: id, pages: r.text });
        await db.workspaces.bulkPut(r.workspaces);
        await db.annotations.bulkPut(r.annotations);
        await db.messages.bulkPut(r.messages);
        for (const { file, ...a } of r.assets ?? []) {
          const it = files.added?.find((f) => f.name === file);
          if (it) await db.assets.put({ ...a, data: it.data });
        }
        if (r.folder) await db.folders.put({ ...r.folder, parentId: null });
        await db.collections.bulkPut(r.collections);
      });
      count++;
    } catch (error) { console.error(error); }
  }
  if (count) useUi.getState().toast(`Found ${count} ${count === 1 ? 'paper' : 'papers'} in your library folder.`);
  return count;
}

/** Keeps the library folder in step with the app. */
export async function watchForFolder(): Promise<void> {
  const s = shell();
  if (!s) return;
  const tabs = (await settings.get<{ tabs: Id[] }>('tabs'))?.tabs ?? [];
  for (const p of useLibrary.getState().papers) if (!onDisk.has(p.id) || tabs.includes(p.id)) mark(p.id);

  useLibrary.subscribe((now, old) => {
    if (now.papers === old.papers) return;
    const before = new Map(old.papers.map((p) => [p.id, p]));
    for (const p of now.papers) { if (before.get(p.id) !== p) mark(p.id); before.delete(p.id); }
    for (const id of before.keys()) {
      waiting.delete(id);
      running = running.then(() => s.remove(id)).then(() => { onDisk.delete(id); }, (e) => console.error(e));
    }
  });
  useWorkspace.subscribe((now, old) => {
    const id = now.session?.paper.id;
    if (id && old.session?.paper.id === id && (now.annotations !== old.annotations || now.session !== old.session || now.layout !== old.layout)) mark(id);
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void flushFolder(); });
}
