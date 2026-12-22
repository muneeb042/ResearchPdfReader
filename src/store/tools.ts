import { create } from 'zustand';
import type { MarkupKind, NoteKind, ShapeKind } from '../model/types';
import type { Granularity } from '../pdf/text';
import { settings } from '../db/repository';

export type Tool = 'select' | 'hand' | 'markup' | 'pen' | 'marker' | 'eraser' | 'shape' | 'note' | 'text' | 'math' | 'region';
export type FingerMode = 'auto' | 'draw' | 'pan';

export interface StrokeStyle { color: string; width: number; opacity: number }

export interface ToolStyles {
  pen: StrokeStyle;
  marker: StrokeStyle;
  markup: { kind: MarkupKind; color: string; granularity: Granularity };
  eraser: { mode: 'stroke' | 'partial'; size: number };
  shape: StrokeStyle & { kind: ShapeKind; fill: boolean };
  note: { kind: NoteKind };
  text: { color: string; size: number };
  math: { color: string; size: number };
}

export const INKS = ['#1b1f24', '#1f3a5f', '#1d6fb8', '#c0392b', '#2f7d4f', '#7a4fa3', '#c77700'];
export const COLOR_NAMES: Record<string, string> = {
  '#1b1f24': 'Black', '#1f3a5f': 'Navy', '#1d6fb8': 'Blue', '#c0392b': 'Red', '#2f7d4f': 'Green', '#7a4fa3': 'Purple', '#c77700': 'Orange',
  '#ffe066': 'Yellow', '#b2ebc1': 'Mint', '#aed9ff': 'Sky', '#ffc2d1': 'Pink', '#e0c8ff': 'Lilac', '#ffd09b': 'Peach',
};
export const HIGHLIGHTS = ['#ffe066', '#b2ebc1', '#aed9ff', '#ffc2d1', '#e0c8ff', '#ffd09b'];
export const PEN_WIDTHS = [0.8, 1.4, 2.4, 4];
export const MARKER_WIDTHS = [8, 13, 20];

export const defaultStyles: ToolStyles = {
  pen: { color: INKS[1]!, width: 1.4, opacity: 1 },
  marker: { color: HIGHLIGHTS[0]!, width: 13, opacity: 0.75 },
  markup: { kind: 'highlight', color: HIGHLIGHTS[0]!, granularity: 'text' },
  eraser: { mode: 'stroke', size: 12 },
  shape: { kind: 'arrow', color: INKS[3]!, width: 1.4, opacity: 1, fill: false },
  note: { kind: 'note' },
  text: { color: INKS[0]!, size: 12 },
  math: { color: INKS[0]!, size: 14 },
};

interface ToolState {
  tool: Tool;
  /** Tool to return to after a held key or one-off tool. */
  previous: Tool;
  styles: ToolStyles;
  finger: FingerMode;
  /** Set once a stylus touches the canvas; fingers then pan and palms are ignored. */
  penSeen: boolean;
  setTool(tool: Tool): void;
  setStyle<K extends keyof ToolStyles>(tool: K, patch: Partial<ToolStyles[K]>): void;
  setFinger(mode: FingerMode): void;
  notePen(): void;
  load(): Promise<void>;
}

const save = (s: ToolState) => void settings.set('tools', { styles: s.styles, finger: s.finger, penSeen: s.penSeen }).catch(() => {});

export const useTools = create<ToolState>((set, get) => ({
  tool: 'select',
  previous: 'select',
  styles: defaultStyles,
  finger: 'auto',
  penSeen: false,
  setTool: (tool) => set((s) => (s.tool === tool ? s : { tool, previous: s.tool })),
  setStyle: (tool, patch) => {
    set((s) => ({ styles: { ...s.styles, [tool]: { ...s.styles[tool], ...patch } } }));
    save(get());
  },
  setFinger: (finger) => { set({ finger }); save(get()); },
  notePen: () => { if (!get().penSeen) { set({ penSeen: true }); save(get()); } },
  async load() {
    const saved = await settings.get<Partial<Pick<ToolState, 'styles' | 'finger' | 'penSeen'>>>('tools');
    if (!saved) return;
    const styles = { ...defaultStyles };
    for (const key of Object.keys(styles) as (keyof ToolStyles)[]) {
      Object.assign(styles, { [key]: { ...defaultStyles[key], ...saved.styles?.[key] } });
    }
    set({ styles, finger: saved.finger ?? 'auto', penSeen: saved.penSeen ?? false });
  },
}));

export const fingerDraws = (s: Pick<ToolState, 'finger' | 'penSeen'>) =>
  s.finger === 'draw' || (s.finger === 'auto' && !s.penSeen);
