import { create } from 'zustand';
import type { Id } from '../model/types';
import { settings } from '../db/repository';

export type SideTab = 'assistant' | 'notes' | 'outline';
export type Dialog =
  | { kind: 'details'; paperId: Id }
  | { kind: 'export' }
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

let nextToast = 1;
const save = (s: UiState) => {
  if (!isNarrow()) void settings.set('ui', { library: s.library, side: s.side, sideTab: s.sideTab }).catch(() => {});
};

export const useUi = create<UiState>((set, get) => ({
  library: true,
  side: true,
  sideTab: 'assistant',
  dialog: null,
  toasts: [],
  find: false,
  toggleLibrary(open) {
    const library = open ?? !get().library;
    set({ library, ...(library && isNarrow() ? { side: false } : {}) });
    save(get());
  },
  toggleSide(open) {
    const side = open ?? !get().side;
    set({ side, ...(side && isNarrow() ? { library: false } : {}) });
    save(get());
  },
  openSide(sideTab) {
    set({ side: true, sideTab, ...(isNarrow() ? { library: false } : {}) });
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
    if (saved) set(saved);
  },
}));

// Turning a tablet or shrinking the window would otherwise leave both panels covering the paper.
if (typeof window !== 'undefined' && 'addEventListener' in window) {
  let narrow = isNarrow();
  window.addEventListener('resize', () => {
    if (narrow === isNarrow()) return;
    narrow = !narrow;
    void useUi.getState().load();
  });
}
