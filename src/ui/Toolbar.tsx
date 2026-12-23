import { useRef, type ReactNode } from 'react';
import {
  BookOpen, Circle, ClipboardPaste, FilePlus2, FileUp, Library, Download, Eraser, FileText, Hand, Highlighter, MousePointer2, MoveUpRight, PanelLeft, PanelRight,
  PenLine, Minus, Redo2, ScrollText, Sigma, Slash, Square, StickyNote, Strikethrough, TextSelect, Type, Underline, Undo2, Search, X, Plus as PlusIcon,
} from 'lucide-react';
import { useWorkspace } from '../store/workspace';
import { useLibrary } from '../store/library';
import { useUi } from '../store/ui';
import {
  COLOR_NAMES, HIGHLIGHTS, INKS, MARKER_WIDTHS, PEN_WIDTHS, useTools, type FingerMode, type Tool, type ToolStyles,
} from '../store/tools';
import { NOTE_KINDS, type LayoutMode } from '../model/types';
import { addFiles, pasteFromClipboard } from '../canvas/addToCanvas';
import { Menu } from './Menu';
import { ThemeMenu } from './ThemeMenu';
import { shown, useTheme } from '../theme';
import { WorkspaceMenu } from './WorkspaceMenu';

const LAYOUTS: { mode: LayoutMode; label: string; icon: ReactNode }[] = [
  { mode: 'single', label: 'Single page', icon: <FileText /> },
  { mode: 'double', label: 'Two pages side by side', icon: <BookOpen /> },
  { mode: 'continuous', label: 'Continuous scroll', icon: <ScrollText /> },
];

const TOOLS: ({ tool: Tool; label: string; key: string; icon: ReactNode } | null)[] = [
  { tool: 'select', label: 'Select', key: 'V', icon: <MousePointer2 /> },
  { tool: 'hand', label: 'Pan', key: 'H', icon: <Hand /> },
  null,
  { tool: 'markup', label: 'Highlight text', key: 'L', icon: <TextSelect /> },
  { tool: 'pen', label: 'Pen', key: 'P', icon: <PenLine /> },
  { tool: 'marker', label: 'Highlighter pen', key: 'M', icon: <Highlighter /> },
  { tool: 'eraser', label: 'Eraser', key: 'E', icon: <Eraser /> },
  null,
  { tool: 'shape', label: 'Shapes and arrows', key: 'S', icon: <MoveUpRight /> },
  { tool: 'note', label: 'Note', key: 'N', icon: <StickyNote /> },
  { tool: 'text', label: 'Text box', key: 'T', icon: <Type /> },
  { tool: 'math', label: 'Formula', key: 'Q', icon: <Sigma /> },
];

export function Tabs() {
  const tabs = useWorkspace((s) => s.tabs);
  const active = useWorkspace((s) => (s.phase.kind === 'empty' ? null : s.session?.paper.id ?? null));
  const phase = useWorkspace((s) => s.phase);
  const papers = useLibrary((s) => s.papers);
  const { openPaper, closePaper, goHome } = useWorkspace.getState();
  if (!tabs.length) return null;
  return (
    <nav className="tabs" aria-label="Open papers">
      <button className={`tab tab-home${phase.kind === 'empty' ? ' is-active' : ''}`} onClick={() => void goHome()}>Library</button>
      {tabs.map((id) => {
        const paper = papers.find((p) => p.id === id);
        if (!paper) return null;
        return (
          <div key={id} className={`tab${active === id ? ' is-active' : ''}`} onAuxClick={(e) => { if (e.button === 1) void closePaper(id); }}>
            <button className="tab-title" title={paper.title} aria-current={active === id ? 'page' : undefined} onClick={() => void openPaper(id)}>{paper.title}</button>
            <button className="tab-close" aria-label={`Close ${paper.title}`} onClick={() => void closePaper(id)}><X /></button>
          </div>
        );
      })}
    </nav>
  );
}

export function Toolbar() {
  const open = useWorkspace((s) => s.phase.kind === 'open');
  const mode = useWorkspace((s) => s.layout.mode);
  const canUndo = useWorkspace((s) => s.canUndo);
  const canRedo = useWorkspace((s) => s.canRedo);
  const tool = useTools((s) => s.tool);
  const library = useUi((s) => s.library);
  const side = useUi((s) => s.side);
  const { setLayout, undo, redo } = useWorkspace.getState();
  const ui = useUi.getState();

  return (
    <header className="toolbar" role="toolbar" aria-label="Tools">
      <div className="toolbar-group">
        <button className="icon" title="Library ([)" aria-pressed={library} onClick={() => ui.toggleLibrary()}><PanelLeft /></button>
        {open && <WorkspaceMenu />}
      </div>
      {open && (
        <div className="toolbar-scroll">
          <div className="segmented" role="group" aria-label="Page layout">
            {LAYOUTS.map((l) => <button key={l.mode} className="icon" title={l.label} aria-label={l.label} aria-pressed={mode === l.mode} onClick={() => setLayout(l.mode)}>{l.icon}</button>)}
          </div>
          <div className="toolbar-tools" role="group" aria-label="Annotation tools">
            {TOOLS.map((t, i) => t
              ? <button key={t.tool} className="icon" title={`${t.label} (${t.key})`} aria-label={t.label} aria-pressed={tool === t.tool} onClick={() => useTools.getState().setTool(t.tool)}>{t.icon}</button>
              : <i key={i} className="toolbar-line" />)}
          </div>
          <div className="toolbar-group">
            <button className="icon" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!canUndo} onClick={undo}><Undo2 /></button>
            <button className="icon" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!canRedo} onClick={redo}><Redo2 /></button>
          </div>
        </div>
      )}
      <div className="toolbar-group toolbar-end">
        <ThemeMenu />
        {open && (
          <>
            <AddMenu />
            <button className="icon" title="Find in the paper (Ctrl+F)" aria-label="Find in the paper" onClick={() => ui.setFind(true)}><Search /></button>
            <button className="icon" title="Export" aria-label="Export" onClick={() => ui.show({ kind: 'export' })}><Download /></button>
            <button className="icon" title="Side panel (])" aria-label="Side panel" aria-pressed={side} onClick={() => ui.toggleSide()}><PanelRight /></button>
          </>
        )}
      </div>
    </header>
  );
}

/** Everything that can join the paper on its canvas. */
function AddMenu() {
  const field = useRef<HTMLInputElement>(null);
  return (
    <>
      <Menu label="Add to this canvas" align="right" button={<FilePlus2 />}>
        <button role="menuitem" onClick={() => field.current?.click()}><FileUp />PDF or picture from this device</button>
        <button role="menuitem" onClick={() => useUi.getState().show({ kind: 'add-paper' })}><Library />Paper from your library</button>
        <button role="menuitem" onClick={() => void pasteFromClipboard()}><ClipboardPaste />Paste a picture or text</button>
      </Menu>
      <input ref={field} type="file" accept="application/pdf,.pdf,image/*" multiple hidden data-testid="add-files" onChange={(e) => {
        const files = [...(e.target.files ?? [])];
        e.target.value = '';
        if (files.length) void addFiles(files);
      }} />
    </>
  );
}

function Swatches({ colors, value, onPick }: { colors: string[]; value: string; onPick(c: string): void }) {
  // Inks look the way they will on the page.
  const dark = useTheme((s) => s.dark) && colors === INKS;
  return (
    <span className="bar-swatches" role="group" aria-label="Colour">
      {colors.map((c) => <button key={c} className="swatch" style={{ background: shown(c, dark) }} aria-label={`Colour ${COLOR_NAMES[c]}`} aria-pressed={value === c} onClick={() => onPick(c)} />)}
      <label className="swatch swatch-custom" title="Any colour" style={colors.includes(value) ? undefined : { background: shown(value, dark) }}>
        <input type="color" value={value} aria-label="Custom colour" onChange={(e) => onPick(e.target.value)} />
      </label>
    </span>
  );
}

function Widths({ widths, value, onPick }: { widths: number[]; value: number; onPick(w: number): void }) {
  const largest = widths.at(-1)!;
  return (
    <span className="widths" role="group" aria-label="Thickness">
      {widths.map((w) => (
        <button key={w} className="icon" title={`${w} pt`} aria-label={`${w} points thick`} aria-pressed={value === w} onClick={() => onPick(w)}>
          <i style={{ width: 4 + (w / largest) * 11, height: 4 + (w / largest) * 11 }} />
        </button>
      ))}
    </span>
  );
}

const Opacity = ({ value, onPick }: { value: number; onPick(v: number): void }) => (
  <label className="opacity" title="Opacity">
    <input type="range" min={0.1} max={1} step={0.05} value={value} aria-label="Opacity" onChange={(e) => onPick(Number(e.target.value))} />
    <output>{Math.round(value * 100)}%</output>
  </label>
);

function Choice<T extends string>({ options, value, onPick, label }: { options: { value: T; label: string; icon?: ReactNode }[]; value: T; onPick(v: T): void; label: string }) {
  return (
    <span className="segmented" role="group" aria-label={label}>
      {options.map((o) => <button key={o.value} className={o.icon ? 'icon' : 'text'} title={o.label} aria-label={o.label} aria-pressed={value === o.value} onClick={() => onPick(o.value)}>{o.icon ?? o.label}</button>)}
    </span>
  );
}

/** Settings of the active tool, shown under the toolbar only when it has any. */
export function ToolOptions() {
  const tool = useTools((s) => s.tool);
  const styles = useTools((s) => s.styles);
  const finger = useTools((s) => s.finger);
  const textReady = useWorkspace((s) => s.text !== null);
  const { setStyle, setFinger } = useTools.getState();
  const set = <K extends keyof ToolStyles>(key: K) => (patch: Partial<ToolStyles[K]>) => setStyle(key, patch);

  let body: ReactNode = null;
  switch (tool) {
    case 'pen': case 'marker': {
      const s = styles[tool], update = set(tool);
      body = (
        <>
          <Swatches colors={tool === 'pen' ? INKS : HIGHLIGHTS} value={s.color} onPick={(color) => update({ color })} />
          <i className="bar-line" />
          <Widths widths={tool === 'pen' ? PEN_WIDTHS : MARKER_WIDTHS} value={s.width} onPick={(width) => update({ width })} />
          <i className="bar-line" />
          <Opacity value={s.opacity} onPick={(opacity) => update({ opacity })} />
        </>
      );
      break;
    }
    case 'markup': {
      const s = styles.markup, update = set('markup');
      body = (
        <>
          <Choice label="Style" value={s.kind} onPick={(kind) => update({ kind, color: (kind === 'highlight' ? HIGHLIGHTS[0] : INKS[3])! })} options={[
            { value: 'highlight', label: 'Highlight', icon: <Highlighter /> }, { value: 'underline', label: 'Underline', icon: <Underline /> }, { value: 'strike', label: 'Strike through', icon: <Strikethrough /> },
          ]} />
          <Swatches colors={s.kind === 'highlight' ? HIGHLIGHTS : INKS} value={s.color} onPick={(color) => update({ color })} />
          <i className="bar-line" />
          <Choice label="Mark by" value={s.granularity} onPick={(granularity) => update({ granularity })} options={[
            { value: 'text', label: 'Text' }, { value: 'sentence', label: 'Sentence' }, { value: 'paragraph', label: 'Paragraph' }, { value: 'section', label: 'Section' },
          ]} />
          {!textReady && <span className="hint">Reading the text…</span>}
        </>
      );
      break;
    }
    case 'eraser': body = (
      <>
        <Choice label="Erase" value={styles.eraser.mode} onPick={(mode) => set('eraser')({ mode })} options={[{ value: 'stroke', label: 'Whole strokes' }, { value: 'partial', label: 'Parts of strokes' }]} />
        <Widths widths={[8, 12, 24]} value={styles.eraser.size} onPick={(size) => set('eraser')({ size })} />
      </>
    ); break;
    case 'shape': {
      const s = styles.shape, update = set('shape');
      body = (
        <>
          <Choice label="Shape" value={s.kind} onPick={(kind) => update({ kind })} options={[
            { value: 'arrow', label: 'Arrow', icon: <MoveUpRight /> }, { value: 'line', label: 'Line', icon: <Slash /> },
            { value: 'rect', label: 'Rectangle', icon: <Square /> }, { value: 'ellipse', label: 'Ellipse', icon: <Circle /> },
          ]} />
          <Swatches colors={INKS} value={s.color} onPick={(color) => update({ color })} />
          <i className="bar-line" />
          <Widths widths={PEN_WIDTHS} value={s.width} onPick={(width) => update({ width })} />
          {(s.kind === 'rect' || s.kind === 'ellipse') && <label className="check"><input type="checkbox" checked={s.fill} onChange={(e) => update({ fill: e.target.checked })} />Fill</label>}
          <Opacity value={s.opacity} onPick={(opacity) => update({ opacity })} />
        </>
      );
      break;
    }
    case 'note': body = (
      <>
        <span className="kinds" role="group" aria-label="Kind of note">
          {NOTE_KINDS.map((k) => <button key={k.kind} className="kind" aria-pressed={styles.note.kind === k.kind} onClick={() => set('note')({ kind: k.kind })}><i style={{ background: k.color }} />{k.label}</button>)}
        </span>
        <span className="hint">Click a passage, or any empty spot</span>
      </>
    ); break;
    case 'text': case 'math': {
      const s = styles[tool], update = set(tool);
      body = (
        <>
          <Swatches colors={INKS} value={s.color} onPick={(color) => update({ color })} />
          <i className="bar-line" />
          <span className="stepper">
            <button className="icon" aria-label="Smaller" disabled={s.size <= 7} onClick={() => update({ size: s.size - 1 })}><Minus /></button>
            <output>{s.size} pt</output>
            <button className="icon" aria-label="Larger" disabled={s.size >= 48} onClick={() => update({ size: s.size + 1 })}><PlusIcon /></button>
          </span>
          <span className="hint">Click where it should go</span>
        </>
      );
      break;
    }
  }
  if (!body) return null;
  const draws = tool === 'pen' || tool === 'marker' || tool === 'eraser';
  return (
    <div className="options" role="toolbar" aria-label="Tool settings">
      {body}
      {draws && 'ontouchstart' in window && (
        <label className="finger">Finger
          <select value={finger} onChange={(e) => setFinger(e.target.value as FingerMode)}>
            <option value="auto">draws until a pen is used</option><option value="draw">always draws</option><option value="pan">always pans</option>
          </select>
        </label>
      )}
    </div>
  );
}

