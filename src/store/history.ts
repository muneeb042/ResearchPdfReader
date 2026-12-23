import type { Annotation, Id } from '../model/types';
import type { CanvasPages } from './documents';

export interface Change { before: Annotation | null; after: Annotation | null }
export interface PageChange { before: CanvasPages; after: CanvasPages }
export interface Entry { changes: Map<Id, Change>; pages?: PageChange; key?: string; at: number }
export interface Step { values: [Id, Annotation | null][]; canvas?: CanvasPages }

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

  /** A change to the pages on the canvas, with any items that come or go with them. */
  recordPages(pages: PageChange, changes: Map<Id, Change> = new Map()) {
    this.undone = [];
    this.add({ changes: new Map(changes), pages, at: Date.now() });
  }

  private add(entry: Entry) {
    this.done.push(entry);
    if (this.done.length > LIMIT) this.done.shift();
  }

  undo(): Step | null {
    const entry = this.done.pop();
    if (!entry) return null;
    this.undone.push(entry);
    return { values: [...entry.changes].map(([id, c]) => [id, c.before]), ...(entry.pages ? { canvas: entry.pages.before } : {}) };
  }

  redo(): Step | null {
    const entry = this.undone.pop();
    if (!entry) return null;
    delete entry.key;
    this.done.push(entry);
    return { values: [...entry.changes].map(([id, c]) => [id, c.after]), ...(entry.pages ? { canvas: entry.pages.after } : {}) };
  }

  /** Forgets an item entirely, as when an empty text box is abandoned. */
  forget(id: Id) {
    for (const list of [this.done, this.undone]) for (const e of list) e.changes.delete(id);
    this.done = this.done.filter((e) => e.changes.size || e.pages);
    this.undone = this.undone.filter((e) => e.changes.size || e.pages);
  }
}
