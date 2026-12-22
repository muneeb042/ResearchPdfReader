import type { Annotation, Id } from '../model/types';
import { annotations } from './repository';
import { describeStorageError } from './database';

export type SaveState = { status: 'saved' | 'saving' } | { status: 'failed'; message: string };

/**
 * Writes annotation changes as they happen. Pending changes are merged per item, kept until
 * the write succeeds, and retried after a failure, so nothing is dropped silently.
 */
export class AnnotationSaver {
  private pending = new Map<Id, Annotation | null>();
  private running: Promise<void> | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;

  constructor(private onState: (state: SaveState) => void, private onSaved: () => void = () => {}) {}

  get dirty() { return this.pending.size > 0 || this.running !== null; }

  queue(changes: Iterable<[Id, Annotation | null]>) {
    for (const [id, value] of changes) this.pending.set(id, value);
    if (this.pending.size) void this.flush();
  }

  flush(): Promise<void> {
    clearTimeout(this.retry);
    this.running ??= this.drain().finally(() => { this.running = null; });
    return this.running;
  }

  private async drain() {
    while (this.pending.size) {
      const batch = new Map(this.pending);
      this.onState({ status: 'saving' });
      try {
        await annotations.apply({
          put: [...batch.values()].filter((a) => a !== null),
          remove: [...batch].filter(([, a]) => a === null).map(([id]) => id),
        });
      } catch (error) {
        this.onState({ status: 'failed', message: describeStorageError(error) });
        this.retry = setTimeout(() => void this.flush(), 5000);
        return;
      }
      // Keep anything that changed again while the write was under way.
      for (const [id, value] of batch) if (this.pending.get(id) === value) this.pending.delete(id);
    }
    this.onState({ status: 'saved' });
    this.onSaved();
  }
}
