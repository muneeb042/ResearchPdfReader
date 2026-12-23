import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ImageAnnotation, MathAnnotation, NoteAnnotation, TextAnnotation } from '../model/types';
import { noteKind } from '../model/types';
import { useWorkspace, visibleItems } from '../store/workspace';
import { DocumentHeaders } from '../canvas/DocumentHeader';
import { assets } from '../db/repository';
import { mostlyWhite } from '../pdf/photos';
import { shown, useTheme } from '../theme';
import { useView } from '../store/view';
import { RichText, texToHtml } from '../ui/RichText';
import { NoteKindPicker } from './NoteKindPicker';

type ObjectAnnotation = ImageAnnotation | NoteAnnotation | TextAnnotation | MathAnnotation;

/** Pictures, notes, text boxes and formulas. They are real HTML, placed in the same world space as the pages. */
export function ObjectLayer() {
  const world = useRef<HTMLDivElement>(null);
  const annotations = useWorkspace((s) => s.annotations);
  const drafts = useWorkspace((s) => s.drafts);
  const layout = useWorkspace((s) => s.layout);

  useLayoutEffect(() => {
    const apply = (v: { x: number; y: number; zoom: number }) => {
      if (!world.current) return;
      world.current.style.transform = `translate(${-v.x * v.zoom}px, ${-v.y * v.zoom}px) scale(${v.zoom})`;
      world.current.style.setProperty('--unzoom', String(1 / v.zoom));
      world.current.style.setProperty('--zoom', String(v.zoom));
    };
    apply(useView.getState());
    let frame = 0;
    // Moves in the same frame as the canvases, so notes never drift from the page.
    const stop = useView.subscribe(() => { frame ||= requestAnimationFrame(() => { frame = 0; apply(useView.getState()); }); });
    return () => { stop(); cancelAnimationFrame(frame); };
  }, []);

  const items = useMemo(() => [...visibleItems({ annotations, drafts })]
    .filter((a): a is ObjectAnnotation => a.type === 'note' || a.type === 'text' || a.type === 'math' || a.type === 'image')
    // Pictures lie under anything written on them.
    .sort((a, b) => Number(b.type === 'image') - Number(a.type === 'image') || a.z - b.z), [annotations, drafts]);

  return (
    <div ref={world} className="world world-objects">
      {items.map((a) => {
        const page = layout.byPage.get(a.page);
        if (!page) return null;
        const Item = a.type === 'note' ? Note : a.type === 'text' ? TextBox : a.type === 'math' ? Formula : Picture;
        return <Item key={a.id} item={a as never} left={page.x + a.x} top={page.y + a.y} />;
      })}
      <DocumentHeaders />
    </div>
  );
}

interface ItemProps<T> { item: T; left: number; top: number }

const Picture = memo(function Picture({ item, left, top }: ItemProps<ImageAnnotation>) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [light, setLight] = useState(false);
  useEffect(() => {
    let made = '';
    let gone = false;
    assets.get(item.asset).then((file) => {
      if (gone) return;
      if (!file) { setFailed(true); return; }
      made = URL.createObjectURL(new Blob([file.data], { type: file.type }));
      setUrl(made);
    }, () => { if (!gone) setFailed(true); });
    return () => { gone = true; if (made) URL.revokeObjectURL(made); };
  }, [item.asset]);
  const style = { left, top, width: item.w, height: item.h, opacity: item.opacity };
  return url
    ? <img className={`picture${light ? ' is-light' : ''}`} onLoad={(e) => { const { naturalWidth: w, naturalHeight: h } = e.currentTarget; if (w && h) setLight(mostlyWhite(e.currentTarget, { x: 0, y: 0, w, h })); }} src={url} alt={item.name || 'Picture'} draggable={false} style={style} data-id={item.id} />
    : <div className="picture is-waiting" style={style} data-id={item.id}>{failed && 'This picture is missing from storage.'}</div>;
});

const commitText = (item: NoteAnnotation | TextAnnotation, text: string) =>
  useWorkspace.getState().commit([{ ...(useWorkspace.getState().annotations.get(item.id) as typeof item ?? item), text }], `text:${item.id}`);

/** Reports the content's natural height so the box always fits what is written in it. */
function useSettledHeight(id: string, minimum: number, padding: number, deps: unknown[]) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const natural = el.scrollHeight;
    if (natural > 0) useWorkspace.getState().settleHeight(id, Math.max(minimum, natural + padding));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

function Editor({ value, onChange, placeholder, label }: { value: string; onChange(text: string): void; placeholder: string; label: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <div className="grow" data-value={`${value}\u200b`}>
      <textarea
        ref={ref} value={value} rows={1} placeholder={placeholder} aria-label={label} spellCheck
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); useWorkspace.getState().edit(null); }
        }}
      />
    </div>
  );
}

const Note = memo(function Note({ item, left, top }: ItemProps<NoteAnnotation>) {
  const editing = useWorkspace((s) => s.editing === item.id);
  const kind = noteKind(item.kind);
  const body = useSettledHeight(item.id, item.h, 15, [item.text, item.w, editing]);
  return (
    <div
      className="note" style={{ left, top, width: item.w, height: item.h, backgroundColor: item.color }}
      data-id={item.id} data-kind={item.kind} {...(editing ? { 'data-interactive': true } : {})}
    >
      <div ref={body} className="note-inner">
        {editing ? <NoteKindPicker item={item} /> : <div className="note-kind">{kind.label}</div>}
        {editing
          ? <Editor value={item.text} label={`${kind.label} text`} placeholder={PROMPTS[item.kind]} onChange={(t) => commitText(item, t)} />
          : <div className={`note-text${item.text ? '' : ' is-empty'}`} dir="auto">{item.text ? <RichText text={item.text} /> : 'Empty note'}</div>}
      </div>
    </div>
  );
});

const PROMPTS: Record<NoteAnnotation['kind'], string> = {
  note: 'Write a note',
  observation: 'What do you notice?',
  question: 'What is unclear?',
  criticism: 'What does not hold up?',
  limitation: 'What does this not cover?',
  idea: 'What could you try next?',
};

const TextBox = memo(function TextBox({ item, left, top }: ItemProps<TextAnnotation>) {
  const dark = useTheme((s) => s.dark);
  const editing = useWorkspace((s) => s.editing === item.id);
  const body = useSettledHeight(item.id, item.size, 2, [item.text, item.w, item.size, editing]);
  return (
    <div
      className={`textbox${editing ? ' is-editing' : ''}`} style={{ left, top, width: item.w, color: shown(item.color, dark), fontSize: item.size }}
      data-id={item.id} {...(editing ? { 'data-interactive': true } : {})}
    >
      <div ref={body} dir="auto">
        {editing
          ? <Editor value={item.text} label="Text" placeholder="Type here" onChange={(t) => commitText(item, t)} />
          : <div className="textbox-text"><RichText text={item.text} /></div>}
      </div>
    </div>
  );
});

const SNIPPETS: [string, string][] = [
  ['\\frac{a}{b}', '\\frac{}{}'], ['x^{n}', '^{}'], ['x_{i}', '_{}'], ['\\sqrt{x}', '\\sqrt{}'],
  ['\\sum_{i}', '\\sum_{i=1}^{n} '], ['\\int', '\\int_{}^{} '], ['\\mathbb{E}', '\\mathbb{E}'], ['\\nabla', '\\nabla '],
  ['\\alpha', '\\alpha '], ['\\theta', '\\theta '], ['\\lambda', '\\lambda '], ['\\sigma', '\\sigma '],
  ['\\hat{y}', '\\hat{}'], ['\\mathcal{L}', '\\mathcal{L}'], ['\\in', '\\in '], ['\\leq', '\\leq '],
];

const Formula = memo(function Formula({ item, left, top }: ItemProps<MathAnnotation>) {
  const dark = useTheme((s) => s.dark);
  const editing = useWorkspace((s) => s.editing === item.id);
  const view = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [size, setSize] = useState({ w: item.w, h: item.h });
  const { html, error } = useMemo(() => texToHtml(item.latex || '\\square', true), [item.latex]);

  // The box is as large as the formula it holds.
  useLayoutEffect(() => {
    const el = view.current;
    if (!el || error) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    if (!w || !h) return;
    setSize({ w, h });
    const current = useWorkspace.getState().annotations.get(item.id);
    if (current?.type === 'math' && (Math.abs(current.w - w) > 0.5 || Math.abs(current.h - h) > 0.5)) useWorkspace.getState().settleSize(item.id, w, h);
  }, [html, error, item.id, item.size]);
  useEffect(() => { if (editing) field.current?.focus({ preventScroll: true }); }, [editing]);

  const change = (latex: string) => useWorkspace.getState().commit([{ ...item, latex }], `text:${item.id}`);
  const insert = (snippet: string) => {
    const el = field.current;
    if (!el) return;
    const at = el.selectionStart, end = el.selectionEnd;
    const hole = snippet.indexOf('{}');
    change(item.latex.slice(0, at) + snippet + item.latex.slice(end));
    requestAnimationFrame(() => { el.focus({ preventScroll: true }); const caret = at + (hole >= 0 ? hole + 1 : snippet.length); el.setSelectionRange(caret, caret); });
  };

  return (
    <div className={`formula${editing ? ' is-editing' : ''}`} style={{ left, top, color: shown(item.color, dark) }} data-id={item.id} {...(editing ? { 'data-interactive': true } : {})}>
      <div ref={view} className="formula-view" style={{ fontSize: item.size }}>
        {error ? <code className="formula-raw">{item.latex}</code> : <span dangerouslySetInnerHTML={{ __html: html }} />}
      </div>
      {editing && (
        <div className="formula-editor" style={{ top: size.h + 6 }}>
          <textarea
            ref={field} value={item.latex} rows={2} spellCheck={false} aria-label="LaTeX" placeholder="\mathcal{L} = -\sum_i y_i \log \hat{y}_i"
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); useWorkspace.getState().edit(null); }
            }}
          />
          <div className="formula-keys">
            {SNIPPETS.map(([label, snippet]) => (
              <button key={label} type="button" title={label} aria-label={`Insert ${label}`} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(snippet)}
                dangerouslySetInnerHTML={{ __html: texToHtml(label).html }} />
            ))}
          </div>
          {error && item.latex && <p className="formula-error">{error}</p>}
        </div>
      )}
    </div>
  );
});
