import { splitRich } from '../ui/richParts';
import type { MathBox } from './math';

/** One positioned piece of a laid-out note. Coordinates are relative to the text box. */
export type Piece =
  | { kind: 'text'; text: string; x: number; baseline: number; width: number; plain: boolean }
  | { kind: 'math'; box: MathBox; x: number; baseline: number };

export interface TextTools {
  /** True when the PDF font has every character. */
  plain(text: string): boolean;
  width(text: string, plain: boolean): number;
  math(latex: string, display: boolean): MathBox | null;
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
type Token = { kind: 'word'; text: string; width: number; plain: boolean } | { kind: 'space'; width: number } | { kind: 'math'; box: MathBox; display: boolean };

/** Wraps text with formulas to a width, the way the notes show it on screen. */
export function layoutRich(text: string, width: number, size: number, tools: TextTools, leading = 1.42): { pieces: Piece[]; height: number } {
  const pieces: Piece[] = [];
  let y = 0;

  const flush = (line: Token[], rtl: boolean) => {
    while (line.at(-1)?.kind === 'space') line.pop();
    const ascent = Math.max(size * 0.95, ...line.map((t) => (t.kind === 'math' ? t.box.ascent + size * 0.12 : 0)));
    const descent = Math.max(size * (leading - 0.95), ...line.map((t) => (t.kind === 'math' ? t.box.descent + size * 0.15 : 0)));
    const total = line.reduce((n, t) => n + (t.kind === 'math' ? t.box.width : t.width), 0);
    const only = line.length === 1 && line[0]!.kind === 'math' && line[0]!.display;
    let x = only ? Math.max(0, (width - total) / 2) : rtl ? Math.max(0, width - total) : 0;
    const baseline = y + ascent;
    for (const token of line) {
      if (token.kind === 'space') {
        const last = pieces.at(-1);
        if (last?.kind === 'text' && last.baseline === baseline) { last.text += ' '; last.width += token.width; }
        x += token.width;
      } else if (token.kind === 'math') {
        pieces.push({ kind: 'math', box: token.box, x, baseline });
        x += token.box.width;
      } else {
        // Neighbouring words are drawn together so joined scripts shape and order correctly.
        const last = pieces.at(-1);
        if (last?.kind === 'text' && last.baseline === baseline && last.plain === token.plain && Math.abs(last.x + last.width - x) < 0.01) {
          last.text += token.text; last.width += token.width;
        } else pieces.push({ kind: 'text', text: token.text, x, baseline, width: token.width, plain: token.plain });
        x += token.width;
      }
    }
    y += ascent + descent;
  };

  const word = (s: string): Token => { const plain = tools.plain(s); return { kind: 'word', text: s, plain, width: tools.width(s, plain) }; };
  let line: Token[] = [];
  let used = 0;
  let paragraph = '';
  const newline = () => { flush(line, RTL.test(paragraph.trim().slice(0, 1))); line = []; used = 0; };
  const add = (token: Token) => {
    const w = token.kind === 'math' ? token.box.width : token.width;
    if (used + w > width + 0.5 && line.some((t) => t.kind !== 'space') && token.kind !== 'space') newline();
    if (token.kind === 'space' && !line.length) return;
    line.push(token); used += w;
  };

  for (const part of splitRich(text)) {
    if (part.kind === 'math') {
      const box = tools.math(part.latex, part.display);
      if (!box) { for (const s of `$${part.latex}$`.split(' ')) { add(word(s)); add({ kind: 'space', width: tools.width(' ', true) }); } continue; }
      if (part.display && line.length) newline();
      add({ kind: 'math', box, display: part.display });
      if (part.display) newline();
      continue;
    }
    part.text.split('\n').forEach((row, i) => {
      if (i) { newline(); paragraph = ''; }
      paragraph += row;
      for (const s of row.split(/(\s+)/)) {
        if (!s) continue;
        if (/^\s+$/.test(s)) { add({ kind: 'space', width: tools.width(' ', true) * s.length }); continue; }
        const token = word(s) as Token & { kind: 'word' };
        if (token.width <= width) { add(token); continue; }
        // Break words longer than the box, such as links.
        let run = '';
        for (const ch of s) {
          if (run && tools.width(run + ch, tools.plain(run + ch)) > width) { add(word(run)); run = ''; }
          run += ch;
        }
        if (run) add(word(run));
      }
    });
  }
  if (line.length || !pieces.length) newline();
  return { pieces, height: y };
}
