import { create } from 'zustand';
import type { Id } from '../model/types';
import { settings } from '../db/repository';

export type SideTab = 'notes' | 'outline';
export type Dialog =
  | { kind: 'details'; paperId: Id }
  | { kind: 'export' }
  | { kind: 'add-paper' }
  | { kind: 'shortcuts' }
  | { kind: 'backup' }
  | { kind: 'confirm'; title: string; body: string; action: string; danger?: boolean; run(): void | Promise<void> }
  | { kind: 'prompt'; title: string; label: string; value: string; action: string; run(value: string): void | Promise<void> };

export interface Toast { id: number; text: string; tone: 'info' | 'error'; action?: { label: string; run(): void } }

interface UiState {
  library: boolean;
  side: boolean;
  sideTab: SideTab;
  dialog: Dialog | null;
  toasts: Toast[];
  find: boolean;
  toggleLibrary(open?: boolean): void;
  toggleSide(open?: boolean): void;
  openSide(tab: SideTab): void;
  show(dialog: Dialog | null): void;
  toast(text: string, options?: { tone?: Toast['tone']; action?: Toast['action'] }): void;
  dismiss(id: number): void;
  setFind(open: boolean): void;
  load(): Promise<void>;
}

/** Below this width the side panels lie over the canvas instead of beside it. */
export const isNarrow = () => typeof window !== 'undefined' && window.innerWidth < 900;

/** Below this width there is room beside the paper for one panel, not two. */
const onePanel = () => typeof window !== 'undefined' && window.innerWidth < 1200;

let nextToast = 1;
const save = (s: UiState) => {
  if (!isNarrow()) void settings.set('ui', { library: s.library, side: s.side, sideTab: s.sideTab }).catch(() => {});
};

export const useUi = create<UiState>((set, get) => ({
  library: true,
  side: true,
  sideTab: 'notes',
  dialog: null,
  toasts: [],
  find: false,
  toggleLibrary(open) {
    const library = open ?? !get().library;
    set({ library, ...(library && onePanel() ? { side: false } : {}) });
    save(get());
  },
  toggleSide(open) {
    const side = open ?? !get().side;
    set({ side, ...(side && onePanel() ? { library: false } : {}) });
    save(get());
  },
  openSide(sideTab) {
    set({ side: true, sideTab, ...(onePanel() ? { library: false } : {}) });
    save(get());
  },
  show: (dialog) => set({ dialog }),
  toast(text, { tone = 'info', action } = {}) {
    const id = nextToast++;
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, tone, ...(action ? { action } : {}) }] }));
    setTimeout(() => get().dismiss(id), action || tone === 'error' ? 8000 : 3500);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  setFind: (find) => set({ find }),
  async load() {
    if (isNarrow()) { set({ library: false, side: false }); return; }
    const saved = await settings.get<Pick<UiState, 'library' | 'side' | 'sideTab'>>('ui');
    const both = onePanel() && (!saved || (saved.library && saved.side));
    // Earlier versions had a third tab.
    const sideTab = saved?.sideTab === 'outline' ? 'outline' : 'notes';
    set({ ...saved, sideTab, ...(both ? (saved ? { library: false } : { side: false }) : {}) });
  },
}));

// Turning a tablet or shrinking the window would otherwise leave both panels covering the paper.
if (typeof window !== 'undefined' && 'addEventListener' in window) {
  const room = () => (isNarrow() ? 0 : onePanel() ? 1 : 2);
  let last = room();
  window.addEventListener('resize', () => {
    if (last === room()) return;
    last = room();
    void useUi.getState().load();
  });
}
