import type {
  Annotation, Id, LineEnd, MarkupKind, NoteAnchor, NoteAnnotation, NoteKind, PagePoint, PageRect, Point, Rect,
} from '../model/types';
import { newId, noteKind } from '../model/types';
import { takeZ, useWorkspace, type TextSelection } from '../store/workspace';
import { useTools } from '../store/tools';
import type { Layout } from '../canvas/layout';
import { worldBounds } from './geometry';

export const NOTE_WIDTH = 190;
export const NOTE_HEIGHT = 80;

const base = (page: number, color: string, opacity = 1) => {
  const now = Date.now();
  return { id: newId(), workspaceId: useWorkspace.getState().session!.workspace.id, page, color, opacity, z: takeZ(), createdAt: now, updatedAt: now };
};

export const makeInk = (at: PagePoint, tool: 'pen' | 'marker', pressure: number | null): Annotation & { type: 'ink' } => {
  const style = useTools.getState().styles[tool];
  return {
    ...base(at.page, style.color, style.opacity), type: 'ink',
    points: [at.x, at.y, pressure ?? 0.5], width: style.width, marker: tool === 'marker', pressure: pressure !== null,
  };
};

export const makeMarkup = (quads: PageRect[], text: string, kind: MarkupKind, color: string): Annotation => ({
  ...base(quads[0]!.page, color, kind === 'highlight' ? 0.85 : 1), type: 'markup', kind, quads, text, comment: '',
});

export const makeShape = (at: PagePoint, kind: 'rect' | 'ellipse'): Annotation & { type: 'shape' } => {
  const s = useTools.getState().styles.shape;
  return { ...base(at.page, s.color, s.opacity), type: 'shape', kind, x: at.x, y: at.y, w: 0, h: 0, width: s.width, fill: s.fill };
};

export const makeLine = (from: LineEnd, kind: 'line' | 'arrow'): Annotation & { type: 'line' } => {
  const s = useTools.getState().styles.shape;
  return { ...base(from.page, s.color, s.opacity), type: 'line', kind, from, to: { ...from }, width: s.width };
};

export const makeNote = (at: PagePoint, kind: NoteKind, anchor?: NoteAnchor, text = ''): NoteAnnotation => ({
  ...base(at.page, noteKind(kind).color), type: 'note', kind, text,
  x: at.x, y: at.y, w: NOTE_WIDTH, h: NOTE_HEIGHT, ...(anchor ? { anchor } : {}),
});

export const makeText = (at: PagePoint, text = ''): Annotation => {
  const s = useTools.getState().styles.text;
  return { ...base(at.page, s.color), type: 'text', text, size: s.size, x: at.x, y: at.y - s.size * 0.7, w: 180, h: s.size * 1.45 };
};

export const makeMath = (at: PagePoint, latex = ''): Annotation => {
  const s = useTools.getState().styles.math;
  return { ...base(at.page, s.color), type: 'math', latex, size: s.size, x: at.x, y: at.y - s.size, w: 60, h: s.size * 2 };
};

/** A free spot in the margin beside a point on a page, below any notes already there. */
export function marginSpot(layout: Layout, at: PagePoint, height = NOTE_HEIGHT): PagePoint {
  const page = layout.byPage.get(at.page)!;
  const inSpread = layout.mode === 'double';
  // In a spread the outer margins are the open ones.
  const leftSide = inSpread ? at.page % 2 === 0 : at.x < page.w * 0.4;
  const x = leftSide ? -NOTE_WIDTH - 22 : page.w + 22;
  let y = at.y - 10;
  const taken = [...useWorkspace.getState().annotations.values()]
    .filter((a): a is NoteAnnotation => a.type === 'note')
    .flatMap((a) => { const b = worldBounds(a, layout); return b ? [{ ...b, x: b.x - page.x, y: b.y - page.y }] : []; })
    .filter((b) => b.x < x + NOTE_WIDTH && b.x + b.w > x)
    .sort((a, b) => a.y - b.y);
  for (const b of taken) if (b.y < y + height && b.y + b.h > y) y = b.y + b.h + 10;
  return { page: at.page, x, y };
}

const commitAndEdit = (note: NoteAnnotation, edit: boolean) => {
  const w = useWorkspace.getState();
  w.commit([note]);
  w.select([note.id]);
  if (edit) useWorkspace.getState().edit(note.id);
  return note.id;
};

/** Marks up the selected text and returns the new item's id. */
export function markSelection(kind: MarkupKind, color: string): Id | null {
  const w = useWorkspace.getState();
  if (!w.textSelection) return null;
  const mark = makeMarkup(w.textSelection.quads, w.textSelection.text, kind, color);
  w.commit([mark]);
  w.setTextRange(null);
  return mark.id;
}

/** Puts a note in the margin tied to a passage. */
export function noteOnSelection(selection: TextSelection, kind: NoteKind): Id {
  const w = useWorkspace.getState();
  const q = selection.quads[0]!;
  const layout = w.layout;
  const page = layout.byPage.get(q.page)!;
  const spot = marginSpot(layout, { page: q.page, x: q.x + q.w / 2, y: q.y });
  const edge = spot.x < 0 ? q.x : q.x + q.w;
  w.setTextRange(null);
  return commitAndEdit(makeNote(spot, kind, {
    page: q.page, x: Math.min(page.w, Math.max(0, edge)), y: q.y + q.h / 2, quote: selection.text.slice(0, 400),
  }), true);
}

export function noteAt(layout: Layout, at: PagePoint, onPage: boolean, markup: (Annotation & { type: 'markup' }) | null): Id {
  const kind = useTools.getState().styles.note.kind;
  if (!onPage) return commitAndEdit(makeNote({ ...at, x: at.x - 8, y: at.y - 8 }, kind), true);
  const anchor: NoteAnchor = markup ? { ...at, annotationId: markup.id, quote: markup.text.slice(0, 400) } : at;
  return commitAndEdit(makeNote(marginSpot(layout, at), kind, anchor), true);
}

/** Saves text (such as an assistant answer) as a margin note beside the current page. */
export function noteFromText(text: string, near?: Point): Id | null {
  const { session, layout, page } = useWorkspace.getState();
  if (!session) return null;
  const id = commitAndEdit(makeNote(marginSpot(layout, { page, x: 9999, y: near?.y ?? 60 }), 'observation', undefined, text), false);
  return id;
}

export const rectFrom = (a: Point, b: Point): Rect => ({
  x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y),
});
