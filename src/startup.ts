import type { Id } from './model/types';
import { settings } from './db/repository';
import { describeStorageError } from './db/database';
import { useLibrary } from './store/library';
import { useTools } from './store/tools';
import { useUi } from './store/ui';
import { useWorkspace } from './store/workspace';

/** Loads saved state and reopens the papers that were open last time. */
export async function start() {
  try {
    await Promise.all([useLibrary.getState().load(), useTools.getState().load(), useUi.getState().load()]);
    const saved = await settings.get<{ tabs: Id[]; active: Id | null }>('tabs');
    const alive = (id: Id | null) => useLibrary.getState().papers.some((p) => p.id === id && !p.deletedAt);
    if (saved) {
      useWorkspace.setState({ tabs: saved.tabs.filter(alive) });
      if (saved.active && alive(saved.active)) await useWorkspace.getState().openPaper(saved.active);
    }
  } catch (error) {
    console.error(error);
    useUi.getState().toast(describeStorageError(error), { tone: 'error' });
    useLibrary.setState({ ready: true });
  }
}

/** Saves what is pending when the window is hidden or closed, and warns if it can't be. */
export function guardAgainstLoss() {
  const flush = () => void useWorkspace.getState().flushAll();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', (e) => { if (useWorkspace.getState().save.status !== 'saved') { flush(); e.preventDefault(); } });
}
