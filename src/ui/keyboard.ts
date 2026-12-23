import { useEffect } from 'react';
import type { CanvasController } from '../canvas/controller';
import { useWorkspace } from '../store/workspace';
import { useTools, INKS, type Tool } from '../store/tools';
import { useUi } from '../store/ui';
import { useView } from '../store/view';
import { useFind } from '../pdf/find';
import { markSelection, noteOnSelection } from '../annotations/create';
import { copyText } from './clipboard';
import { groupOf, rowOf } from '../canvas/layout';
import { copyItems, paste } from '../canvas/addToCanvas';
import { isMovable } from '../annotations/geometry';

export const TOOL_KEYS: Record<string, Tool> = {
  v: 'select', h: 'hand', l: 'markup', p: 'pen', m: 'marker', e: 'eraser', s: 'shape', n: 'note', t: 'text', q: 'math',
};

export const SHORTCUTS: { group: string; keys: [string, string][] }[] = [
  { group: 'Tools', keys: [
    ['V', 'Select'], ['H', 'Pan'], ['L', 'Highlight text'], ['P', 'Pen'], ['M', 'Highlighter pen'], ['E', 'Eraser'], ['S', 'Shapes and arrows'],
    ['N', 'Note'], ['T', 'Text box'], ['Q', 'Formula'],
  ] },
  { group: 'With text selected', keys: [['L', 'Highlight'], ['U', 'Underline'], ['K', 'Strike through'], ['N', 'Note beside it'], ['Ctrl C', 'Copy']] },
  { group: 'Editing', keys: [
    ['Ctrl Z', 'Undo'], ['Ctrl Shift Z', 'Redo'], ['Ctrl D', 'Duplicate'], ['Ctrl C  Ctrl V', 'Copy, and paste items, pictures or text'], ['Ctrl A', 'Select everything on this page'], ['Delete', 'Delete'], ['Arrows', 'Nudge the selection'], ['Shift', 'Straight lines, square shapes'],
  ] },
  { group: 'Moving around', keys: [
    ['Space', 'Hold to pan'], ['Ctrl wheel', 'Zoom'], ['+  −', 'Zoom in or out'], ['0', 'Actual size'], ['1', 'Fit page'], ['2', 'Fit width'],
    ['Page Up  Page Down', 'Previous or next page'], ['Home  End', 'First or last page'], ['Ctrl F', 'Find in the paper'],
  ] },
  { group: 'Panels', keys: [['[', 'Library'], [']', 'Side panel'], ['?', 'This list']] },
];

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** Keyboard control. Returns true when the key was used. */
export function handleKey(e: KeyboardEvent, controller: CanvasController): boolean {
  const w = useWorkspace.getState();
  const tools = useTools.getState();
  const ui = useUi.getState();
  const key = e.key.toLowerCase();
  const mod = e.ctrlKey || e.metaKey;
  if (ui.dialog) return false;

  if (mod) {
    switch (key) {
      case 'z': if (e.shiftKey) w.redo(); else w.undo(); return true;
      case 'y': w.redo(); return true;
      case 'f': if (!w.session) return false; ui.setFind(true); return true;
      case 'd': if (!w.selection.size) return false; w.duplicate(w.selection); return true;
      case 'a': {
        if (!w.session) return false;
        const pages = rowOf(w.layout, w.page);
        tools.setTool('select');
        w.select([...w.annotations.values()].filter((a) => a.type !== 'markup' && pages.includes(a.page)).map((a) => a.id));
        return true;
      }
      case 'c': case 'x':
        if (w.textSelection) { void copyText(w.textSelection.text); return true; }
        if (!w.selection.size) return false;
        copyItems([...w.selection].flatMap((id) => w.annotations.get(id) ?? []).filter(isMovable));
        if (key === 'x') w.removeSelected();
        return true;
      case '=': case '+': w.zoomTo(useView.getState().zoom * 1.2); return true;
      case '-': w.zoomTo(useView.getState().zoom / 1.2); return true;
      case '0': w.zoomTo(1); return true;
      default: return false;
    }
  }
  if (e.altKey) return false;

  if (w.textSelection) {
    const color = INKS[3]!;
    switch (key) {
      case 'l': markSelection('highlight', tools.styles.markup.color); return true;
      case 'u': markSelection('underline', color); return true;
      case 'k': markSelection('strike', color); return true;
      case 'n': noteOnSelection(w.textSelection, tools.styles.note.kind); return true;
      case 'enter': return false;
    }
  }

  switch (key) {
    case 'escape':
      if (controller.active) controller.abort();
      else if (ui.find) { ui.setFind(false); useFind.getState().clear(); }
      else if (w.selection.size || w.textSelection) { w.select([]); w.setTextRange(null); }
      else tools.setTool('select');
      return true;
    case 'delete': case 'backspace': if (!w.selection.size) return false; w.removeSelected(); return true;
    case 'enter': {
      const only = w.selection.size === 1 ? w.annotations.get([...w.selection][0]!) : null;
      if (only?.type === 'note' || only?.type === 'text' || only?.type === 'math') { w.edit(only.id); return true; }
      return false;
    }
    case ' ': controller.setSpace(true); return true;
    case '?': ui.show({ kind: 'shortcuts' }); return true;
    case '[': ui.toggleLibrary(); return true;
    case ']': ui.toggleSide(); return true;
  }
  if (!w.session) return false;

  const step = e.shiftKey ? 10 : 2;
  const v = useView.getState();
  const pan = (dx: number, dy: number) => v.set({ x: v.x + dx / v.zoom, y: v.y + dy / v.zoom, zoom: v.zoom });
  switch (key) {
    case 'arrowleft': if (!controller.nudge(-step, 0)) { if (w.layout.mode === 'single') w.goToPage(turn(-1)); else pan(-60, 0); } return true;
    case 'arrowright': if (!controller.nudge(step, 0)) { if (w.layout.mode === 'single') w.goToPage(turn(1)); else pan(60, 0); } return true;
    case 'arrowup': if (!controller.nudge(0, -step)) pan(0, -60); return true;
    case 'arrowdown': if (!controller.nudge(0, step)) pan(0, 60); return true;
    case 'pageup': w.goToPage(turn(-1)); return true;
    case 'pagedown': w.goToPage(turn(1)); return true;
    case 'home': w.goToPage(ownPages(w)[0]!); return true;
    case 'end': w.goToPage(ownPages(w).at(-1)!); return true;
    case '+': case '=': w.zoomTo(v.zoom * 1.2); return true;
    case '-': w.zoomTo(v.zoom / 1.2); return true;
    case '0': w.zoomTo(1); return true;
    case '1': w.fitView('page'); return true;
    case '2': w.fitView('width'); return true;
  }
  const tool = TOOL_KEYS[key];
  if (tool) { tools.setTool(tool); return true; }
  return false;
}

const ownPages = ({ layout, page }: Pick<ReturnType<typeof useWorkspace.getState>, 'layout' | 'page'>) => groupOf(layout, page)?.order ?? layout.order;

/** Page to show when turning by one page, or by one spread in two-page view. */
export function turn(by: 1 | -1): number {
  const { layout, page } = useWorkspace.getState();
  const order = groupOf(layout, page)?.order ?? layout.order;
  const last = order.length - 1;
  const at = order.indexOf(page);
  const next = layout.mode === 'double' ? at - (at % 2) + by * 2 : at + by;
  // At either end there is nowhere to turn to.
  return next < 0 || next > last ? page : order[next]!;
}

export function useKeyboard(controller: CanvasController) {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (typing(e.target)) return;
      // Keep Enter and Space working on focused buttons.
      if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof HTMLElement && e.target.closest('button, a')) return;
      if (handleKey(e, controller)) e.preventDefault();
    };
    // The paste event carries pictures and files, which a key press doesn't.
    const pasted = (e: ClipboardEvent) => {
      if (typing(e.target) || useUi.getState().dialog || !useWorkspace.getState().session) return;
      e.preventDefault();
      void paste({ files: [...(e.clipboardData?.files ?? [])], text: e.clipboardData?.getData('text/plain') ?? '' });
    };
    window.addEventListener('paste', pasted);
    const up = (e: KeyboardEvent) => { if (e.key === ' ') controller.setSpace(false); };
    const blur = () => controller.setSpace(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('paste', pasted); window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  }, [controller]);
}
