import type { Annotation, Id } from '../model/types';

export interface Change { before: Annotation | null; after: Annotation | null }
/** Which pages were off the canvas before and after a step. */
export interface PageChange { before: number[]; after: number[] }
export interface Entry { changes: Map<Id, Change>; pages?: PageChange; key?: string; at: number }
export interface Step { values: [Id, Annotation | null][]; removedPages?: number[] }

const LIMIT = 400;

/** Undo history as before/after pairs per item. */
export class History {
  private done: Entry[] = [];
  private undone: Entry[] = [];

  get canUndo() { return this.done.length > 0; }
  get canRedo() { return this.undone.length > 0; }

  /** Records a change. Changes sharing a key in quick succession (typing, a slider) become one step. */
  record(changes: Map<Id, Change>, key?: string, now = Date.now()) {
    this.undone = [];
    const last = this.done.at(-1);
    if (key && last?.key === key && now - last.at < 4000) {
      for (const [id, change] of changes) {
        const earlier = last.changes.get(id);
        last.changes.set(id, { before: earlier ? earlier.before : change.before, after: change.after });
      }
      last.at = now;
      return;
    }
    this.add({ changes: new Map(changes), at: now, ...(key ? { key } : {}) });
  }

  recordPages(pages: PageChange) {
    this.undone = [];
    this.add({ changes: new Map(), pages, at: Date.now() });
  }

  private add(entry: Entry) {
    this.done.push(entry);
    if (this.done.length > LIMIT) this.done.shift();
  }

  undo(): Step | null {
    const entry = this.done.pop();
    if (!entry) return null;
    this.undone.push(entry);
    return { values: [...entry.changes].map(([id, c]) => [id, c.before]), ...(entry.pages ? { removedPages: entry.pages.before } : {}) };
  }

  redo(): Step | null {
    const entry = this.undone.pop();
    if (!entry) return null;
    delete entry.key;
    this.done.push(entry);
    return { values: [...entry.changes].map(([id, c]) => [id, c.after]), ...(entry.pages ? { removedPages: entry.pages.after } : {}) };
  }

  /** Forgets an item entirely, as when an empty text box is abandoned. */
  forget(id: Id) {
    for (const list of [this.done, this.undone]) for (const e of list) e.changes.delete(id);
    this.done = this.done.filter((e) => e.changes.size || e.pages);
    this.undone = this.undone.filter((e) => e.changes.size || e.pages);
  }
}
