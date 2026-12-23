import { create } from 'zustand';

export type ThemeId = 'light' | 'paper' | 'sage' | 'dusk' | 'night';
export type ThemeChoice = ThemeId | 'auto';

/** `bar` colours the frame that the system draws around the app. The rest of each theme is in styles/themes.css. */
export const THEMES: { id: ThemeId; label: string; about: string; dark: boolean; bar: string; page: string; ink: string }[] = [
  { id: 'light', label: 'Light', about: 'White pages', dark: false, bar: '#ffffff', page: '#ffffff', ink: '#1d232a' },
  { id: 'paper', label: 'Paper', about: 'Warm and soft', dark: false, bar: '#faf4e6', page: '#f8efdc', ink: '#3a2f22' },
  { id: 'sage', label: 'Sage', about: 'Muted green', dark: false, bar: '#f3f7f0', page: '#e8f1e2', ink: '#22301f' },
  { id: 'dusk', label: 'Dusk', about: 'Dark grey', dark: true, bar: '#22262b', page: '#1f1f1f', ink: '#dfe3e7' },
  { id: 'night', label: 'Night', about: 'Nearly black, for a dark room', dark: true, bar: '#121314', page: '#141414', ink: '#c4bfb6' },
];

interface ThemeState {
  choice: ThemeChoice;
  /** Whether the canvas and its pages take the theme's colours too. */
  pages: boolean;
  theme: ThemeId;
  /** Pages are dark, so ink on them is shown light. */
  dark: boolean;
  choose(choice: ThemeChoice): void;
  setPages(pages: boolean): void;
}

const KEY = 'marginalia-theme';
const device = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
const themeFor = (choice: ThemeChoice): ThemeId => (choice === 'auto' ? (device?.matches ? 'dusk' : 'light') : choice);
const isDark = (id: ThemeId) => THEMES.find((t) => t.id === id)!.dark;

function saved(): { choice: ThemeChoice; pages: boolean } {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { choice?: ThemeChoice; pages?: boolean };
    const known = s.choice === 'auto' || THEMES.some((t) => t.id === s.choice);
    return { choice: known ? s.choice! : 'light', pages: s.pages !== false };
  } catch { return { choice: 'light', pages: true }; }
}

const resolve = (choice: ThemeChoice, pages: boolean) => {
  const theme = themeFor(choice);
  return { choice, pages, theme, dark: pages && isDark(theme) };
};

export const useTheme = create<ThemeState>((set, get) => {
  const change = (choice: ThemeChoice, pages: boolean) => {
    set(resolve(choice, pages));
    try { localStorage.setItem(KEY, JSON.stringify({ choice, pages })); } catch { /* It lasts until the app closes. */ }
  };
  const { choice, pages } = saved();
  return { ...resolve(choice, pages), choose: (c) => change(c, get().pages), setPages: (p) => change(get().choice, p) };
});

if (typeof document !== 'undefined' && document.documentElement) {
  const apply = ({ theme, pages, dark }: ThemeState) => {
    const { dataset } = document.documentElement;
    dataset.theme = theme;
    dataset.canvas = dark ? 'dark' : pages ? 'tinted' : 'plain';
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', THEMES.find((t) => t.id === theme)!.bar);
  };
  apply(useTheme.getState());
  useTheme.subscribe(apply);
  device?.addEventListener?.('change', () => { const s = useTheme.getState(); if (s.choice === 'auto') useTheme.setState(resolve('auto', s.pages)); });
}

const flipped = new Map<string, string>();

/** An ink colour as it is shown. On dark pages dark inks turn light and keep their hue. What is stored and exported never changes. */
export function shown(color: string, dark = useTheme.getState().dark): string {
  if (!dark) return color;
  let out = flipped.get(color);
  if (!out) { out = lighten(color); flipped.set(color, out); }
  return out;
}

function lighten(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const max = Math.max(...rgb), min = Math.min(...rgb), l = (max + min) / 2;
  const target = Math.max(l, 1 - l, 0.66);
  const spread = max - min;
  const s = spread ? spread / (1 - Math.abs(2 * l - 1)) : 0;
  const [r, g, b] = rgb as [number, number, number];
  const h = !spread ? 0 : max === r ? ((g - b) / spread + 6) % 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  // Very dark inks carry almost no visible hue, so theirs isn't exaggerated.
  const c = Math.min(s, l < 0.15 ? 0.15 : 0.85) * (1 - Math.abs(2 * target - 1));
  const part = (k: number) => { const t = (k + h) % 6; return target - c / 2 + c * Math.max(0, Math.min(1, Math.abs(t - 3) - 1)); };
  return `#${[part(0), part(4), part(2)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
}
