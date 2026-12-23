import { db, type StoredAsset } from './database';
import type { Annotation, Collection, Folder, Id, Paper, Workspace } from '../model/types';
import { newId } from '../model/types';

/** All reads and writes go through here, so the storage engine can be swapped in one place. */

export const papers = {
  all: () => db.papers.toArray(),
  get: (id: Id) => db.papers.get(id),
  byHash: (fileHash: string) => db.papers.where({ fileHash }).first(),
  update: (id: Id, patch: Partial<Paper>) => db.papers.update(id, patch),

  async add(paper: Paper, data: ArrayBuffer, text: string[]): Promise<Workspace> {
    const workspace = blankWorkspace(paper.id, 'Main workspace');
    await db.transaction('rw', [db.papers, db.files, db.texts, db.workspaces], async () => {
      await db.papers.put({ ...paper, activeWorkspaceId: workspace.id });
      await db.files.put({ paperId: paper.id, data });
      await db.texts.put({ paperId: paper.id, pages: text });
      await db.workspaces.put(workspace);
    });
    return workspace;
  },

  /** Deletes a paper with its file, workspaces, annotations and chats. */
  async destroy(id: Id) {
    await db.transaction('rw', [db.papers, db.files, db.texts, db.workspaces, db.annotations, db.messages, db.assets], async () => {
      const spaces = await db.workspaces.where({ paperId: id }).primaryKeys();
      await db.annotations.where('workspaceId').anyOf(spaces).delete();
      await db.messages.where('workspaceId').anyOf(spaces).delete();
      await db.workspaces.bulkDelete(spaces);
      await db.assets.where({ paperId: id }).delete();
      await db.files.delete(id);
      await db.texts.delete(id);
      await db.papers.delete(id);
    });
  },
};

export const files = {
  get: async (paperId: Id) => (await db.files.get(paperId))?.data,
  text: async (paperId: Id) => (await db.texts.get(paperId))?.pages,
  allText: () => db.texts.toArray(),
};

export const folders = {
  all: () => db.folders.toArray(),
  put: (folder: Folder) => db.folders.put(folder),
  /** Removes a folder; what was inside moves up to its parent. */
  async remove(folder: Folder) {
    await db.transaction('rw', [db.folders, db.papers], async () => {
      await db.papers.where({ folderId: folder.id }).modify({ folderId: folder.parentId });
      await db.folders.where({ parentId: folder.id }).modify({ parentId: folder.parentId });
      await db.folders.delete(folder.id);
    });
  },
};

export const collections = {
  all: () => db.collections.toArray(),
  put: (collection: Collection) => db.collections.put(collection),
  async remove(id: Id) {
    await db.transaction('rw', [db.collections, db.papers], async () => {
      await db.papers.where('collectionIds').equals(id).modify((p) => { p.collectionIds = p.collectionIds.filter((c) => c !== id); });
      await db.collections.delete(id);
    });
  },
};

export const blankWorkspace = (paperId: Id, name: string): Workspace => ({
  id: newId(), paperId, name, layout: 'continuous', view: null, page: 0, createdAt: Date.now(),
});

export const workspaces = {
  get: (id: Id) => db.workspaces.get(id),
  forPaper: async (paperId: Id) => (await db.workspaces.where({ paperId }).toArray()).sort((a, b) => a.createdAt - b.createdAt),
  put: (workspace: Workspace) => db.workspaces.put(workspace),
  update: (id: Id, patch: Partial<Workspace>) => db.workspaces.update(id, patch),
  async remove(id: Id) {
    await db.transaction('rw', [db.workspaces, db.annotations, db.messages], async () => {
      await db.annotations.where({ workspaceId: id }).delete();
      await db.messages.where({ workspaceId: id }).delete();
      await db.workspaces.delete(id);
    });
  },
};

export interface AnnotationChange { put: Annotation[]; remove: Id[] }

export const annotations = {
  forWorkspace: (workspaceId: Id) => db.annotations.where({ workspaceId }).toArray(),
  async apply({ put, remove }: AnnotationChange) {
    await db.transaction('rw', db.annotations, async () => {
      if (remove.length) await db.annotations.bulkDelete(remove);
      if (put.length) await db.annotations.bulkPut(put);
    });
  },
};

const DAY = 86_400_000;

export const assets = {
  get: (id: Id) => db.assets.get(id),
  put: (asset: StoredAsset) => db.assets.put(asset),
  /** Deletes files nothing on the paper's canvases uses any more. Recent ones stay, since undo may still want them. */
  async tidy(paperId: Id) {
    await db.transaction('rw', [db.assets, db.workspaces, db.annotations], async () => {
      const old = await db.assets.where({ paperId }).filter((a) => a.addedAt < Date.now() - DAY).primaryKeys();
      if (!old.length) return;
      const spaces = await db.workspaces.where({ paperId }).toArray();
      const used = new Set(spaces.flatMap((w) => (w.added ?? []).map((d) => d.id)));
      await db.annotations.where('workspaceId').anyOf(spaces.map((w) => w.id)).each((a) => { if (a.type === 'image') used.add(a.asset); });
      await db.assets.bulkDelete(old.filter((id) => !used.has(id)));
    });
  },
};

export const settings = {
  async get<T>(key: string): Promise<T | undefined> { return (await db.settings.get(key))?.value as T | undefined; },
  set: (key: string, value: unknown) => db.settings.put({ key, value }),
};
