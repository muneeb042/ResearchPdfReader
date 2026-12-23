import Dexie, { type Table } from 'dexie';
import type { Annotation, ChatMessage, Collection, Folder, Id, Paper, Workspace } from '../model/types';

export interface StoredFile { paperId: Id; data: ArrayBuffer }
/** A PDF or picture added to a canvas. It belongs to the paper whose canvas it is on. */
export interface StoredAsset { id: Id; paperId: Id; name: string; type: string; data: ArrayBuffer; addedAt: number }
/** Plain text by page, kept so search can use papers that are not open. */
export interface StoredText { paperId: Id; pages: string[] }
export interface Setting { key: string; value: unknown }

/** Everything lives in the browser's IndexedDB. PDFs are kept byte for byte and never rewritten. */
export class PaperDatabase extends Dexie {
  papers!: Table<Paper, Id>;
  files!: Table<StoredFile, Id>;
  texts!: Table<StoredText, Id>;
  folders!: Table<Folder, Id>;
  collections!: Table<Collection, Id>;
  workspaces!: Table<Workspace, Id>;
  annotations!: Table<Annotation, Id>;
  messages!: Table<ChatMessage, Id>;
  assets!: Table<StoredAsset, Id>;
  settings!: Table<Setting, string>;

  constructor(name = 'paper-workspace') {
    super(name);
    this.version(1).stores({
      papers: 'id, fileHash, openedAt, addedAt, folderId, *collectionIds',
      files: 'paperId',
      texts: 'paperId',
      folders: 'id, parentId',
      collections: 'id',
      workspaces: 'id, paperId',
      annotations: 'id, workspaceId',
      messages: 'id, workspaceId, createdAt',
      settings: 'key',
    });
    // From version 1.2: other PDFs and pictures on a paper's canvas.
    this.version(2).stores({ assets: 'id, paperId' });
  }
}

export const db = new PaperDatabase();

/** Asks the browser not to clear this site's storage when space runs low. */
export async function requestDurableStorage(): Promise<boolean> {
  try {
    if (await navigator.storage?.persisted?.()) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

export function describeStorageError(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  const inner = (error as { inner?: Error } | null)?.inner?.name ?? '';
  if (name === 'QuotaExceededError' || inner === 'QuotaExceededError') {
    return 'This browser is out of storage space. Remove a paper or free up disk space.';
  }
  if (name === 'MissingAPIError' || name === 'InvalidStateError' || name === 'OpenFailedError') {
    return 'This browser is not letting the app store data. Private windows often block it.';
  }
  return 'Your last change could not be saved.';
}
