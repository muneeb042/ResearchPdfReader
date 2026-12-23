import { readFileSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { expect, it } from 'vitest';
import { findPhotos } from '../src/pdf/photos';
import { INKS } from '../src/store/tools';
import { shown, THEMES } from '../src/theme';

const lum = (hex: string) => {
  const full = hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex;
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(full.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
const read = (file: string) => readFileSync(new URL(`../src/styles/${file}`, import.meta.url), 'utf8');
const vars = (block: string) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{3,6})\b/gi)].map((m) => [m[1]!, m[2]!]));
const base = { ...vars(/:root \{[^}]*\}/.exec(read('app.css'))![0]), ...vars(/:root \{[^}]*\}/.exec(read('themes.css'))![0]) };
const colours = (id: string) => ({ ...base, ...vars(new RegExp(`:root\\[data-theme=${id}\\] \\{[^}]*\\}`).exec(read('themes.css'))?.[0] ?? '') }) as Record<string, string>;

it('every theme is easy to read', () => {
  for (const { id, bar } of THEMES) {
    const c = colours(id);
    expect(contrast(c.ink!, c.surface!), `${id} text`).toBeGreaterThan(9);
    expect(contrast(c['ink-2']!, c.surface!), `${id} second text`).toBeGreaterThan(5);
    expect(contrast(c['ink-3']!, c.surface!), `${id} faint text`).toBeGreaterThan(3.7);
    expect(contrast(c['on-accent']!, c.accent!), `${id} buttons`).toBeGreaterThan(5);
    expect(contrast(c.accent!, c['accent-soft']!), `${id} pressed`).toBeGreaterThan(4.5);
    expect(contrast(c.danger!, c.surface!), `${id} warnings`).toBeGreaterThan(4.5);
    expect(c.surface!.length === 4 ? '#ffffff' : c.surface).toBe(bar);
  }
});

it('ink stays visible on every page, and its stored colour is left alone in light themes', () => {
  for (const ink of INKS) {
    expect(shown(ink, false)).toBe(ink);
    for (const t of THEMES) expect(contrast(shown(ink, t.dark), t.page), `${ink} on ${t.id}`).toBeGreaterThan(ink === '#c77700' ? 2.7 : 4);
  }
  expect(new Set(INKS.map((c) => shown(c, true))).size).toBe(INKS.length);
});

it('tells photos from diagrams on white', () => {
  const canvas = createCanvas(600, 800);
  const x = canvas.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, 600, 800);
  x.fillStyle = '#45604a'; x.fillRect(60, 80, 240, 160);
  x.strokeStyle = '#222'; x.strokeRect(330, 90, 200, 140);
  const corners = [0.1, 0.1, 0.1, 0.3, 0.5, 0.1, 0.55, 0.1, 0.55, 0.3, 0.9, 0.1, 0.1, 0.1, 0.1, 0.11, 0.12, 0.1];
  const found = findPhotos(canvas as never, corners, { w: 600, h: 800 });
  expect(found).toHaveLength(1);
  expect(found[0]!.w).toBeCloseTo(0.4);
});
