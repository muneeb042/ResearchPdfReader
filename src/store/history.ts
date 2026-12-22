import type { Annotation, Id } from '../model/types';

export interface Change { before: Annotation | null; after: Annotation | null }
export interface Entry { changes: Map<Id, Change>; key?: string; at: number }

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
    this.done.push({ changes: new Map(changes), at: now, ...(key ? { key } : {}) });
    if (this.done.length > LIMIT) this.done.shift();
  }

  undo(): [Id, Annotation | null][] | null {
    const entry = this.done.pop();
    if (!entry) return null;
    this.undone.push(entry);
    return [...entry.changes].map(([id, c]) => [id, c.before]);
  }

  redo(): [Id, Annotation | null][] | null {
    const entry = this.undone.pop();
    if (!entry) return null;
    delete entry.key;
    this.done.push(entry);
    return [...entry.changes].map(([id, c]) => [id, c.after]);
  }

  /** Forgets an item entirely, as when an empty text box is abandoned. */
  forget(id: Id) {
    for (const list of [this.done, this.undone]) for (const e of list) e.changes.delete(id);
    this.done = this.done.filter((e) => e.changes.size);
    this.undone = this.undone.filter((e) => e.changes.size);
  }
}
