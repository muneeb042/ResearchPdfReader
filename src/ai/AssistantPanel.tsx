import { useEffect, useMemo, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { ArrowUp, Copy, Crop, RotateCcw, Square, StickyNote, Trash2, X } from 'lucide-react';
import type { ChatMessage, ContextItem } from '../model/types';
import { useAssistant } from '../store/assistant';
import { useWorkspace, pageCount } from '../store/workspace';
import { useTools } from '../store/tools';
import { useUi } from '../store/ui';
import { copyText } from '../ui/clipboard';
import { noteFromText } from '../annotations/create';
import { linkCitations, type Citation } from './citations';

const STARTERS = [
  { label: 'Contributions', ask: 'What are the main contributions of this paper, and what is actually new compared with the work it builds on?' },
  { label: 'Method', ask: 'Explain the method step by step, including the key equations and design choices.' },
  { label: 'Experiments', ask: 'Summarize the experiments: datasets, baselines, metrics and the main results with their numbers.' },
  { label: 'Limitations', ask: 'What are the limitations of this work? Separate those the authors state from those you see in the evidence.' },
];

const EXPLAIN: Record<ContextItem['kind'], string> = {
  text: 'Explain this passage in plain terms and say why it matters in the paper.',
  region: 'Explain what this shows. For an equation, define each symbol; for a figure or table, say what to take from it.',
  note: 'Respond to my note using what the paper says.',
};

export function AssistantPanel() {
  const s = useAssistant();
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => { if (!s.status) void s.check(); }, [s]);
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [s.messages, s.streaming]);

  if (!s.status) return <p className="quiet panel-pad">Checking the assistant…</p>;
  const ready = s.status.configured && s.status.codeOk;
  const streaming = s.streaming?.workspaceId === s.workspaceId ? s.streaming : null;

  return (
    <div className="assistant">
      <div className="talk" ref={scroller} data-scroll onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }}>
        {!ready && <Setup />}
        {ready && !s.messages.length && !streaming && (
          <div className="panel-empty">
            <h3>Ask about this paper</h3>
            <p>Answers cite pages, and each quote is checked against the paper. Select text and press A, or draw a box around a figure with R, to ask about that part.</p>
            <div className="starters">
              {STARTERS.map((q) => <button key={q.label} onClick={() => void s.send(q.ask)}>{q.label}</button>)}
            </div>
          </div>
        )}
        {s.messages.map((m, i) => (m.role === 'user' ? <Question key={m.id} message={m} /> : <Answer key={m.id} message={m} last={i === s.messages.length - 1} />))}
        {streaming && (
          <article className="answer" aria-live="polite" aria-busy="true">
            {streaming.text ? <AnswerText text={streaming.text} /> : <p className="thinking">Reading the paper…</p>}
          </article>
        )}
      </div>
      {ready && <Composer busy={!!streaming} />}
    </div>
  );
}

function Setup() {
  const { status, check, setCode } = useAssistant();
  const [code, setTyped] = useState('');
  const [checking, setChecking] = useState(false);
  if (!status) return null;
  if (status.configured) return (
    <form className="setup" onSubmit={(e) => { e.preventDefault(); void setCode(code.trim()); }}>
      <h3>Enter the access code</h3>
      <p>This server asks for a code before it answers. It is the ACCESS_CODE set where the app runs.</p>
      <input className="field" type="password" autoComplete="off" value={code} aria-label="Access code" onChange={(e) => setTyped(e.target.value)} />
      <button className="button" disabled={!code.trim()}>Continue</button>
    </form>
  );
  return (
    <div className="setup">
      <h3>Connect a model to use the assistant</h3>
      <p>{status.reason} Everything else works without it.</p>
      <ol>
        <li>Copy <code>.env.example</code> to <code>.env</code> in the app’s folder.</li>
        <li>Fill in a key for Anthropic, or for any server that speaks the OpenAI format, including a local one such as Ollama.</li>
        <li>Restart the app, then check again.</li>
      </ol>
      <p className="quiet">On a hosted copy, add the same names as environment variables there, with an ACCESS_CODE. The key stays on the server and never reaches this page.</p>
      <button className="button" disabled={checking} onClick={() => { setChecking(true); void check().finally(() => setChecking(false)); }}>{checking ? 'Checking…' : 'Check again'}</button>
    </div>
  );
}

const Chip = ({ item, onRemove }: { item: ContextItem; onRemove?(): void }) => (
  <span className={`chip chip-${item.kind}`}>
    <button title="Show on the page" onClick={() => { if (item.quads) useWorkspace.getState().jumpTo(item.quads); else useWorkspace.getState().goToPage(item.page); }}>
      {item.image ? <img src={item.image} alt={`Region captured on page ${item.page + 1}`} /> : <span className="chip-text">{item.text}</span>}
      <em>p. {item.page + 1}</em>
    </button>
    {onRemove && <button className="icon" aria-label="Remove" onClick={onRemove}><X /></button>}
  </span>
);

const Question = ({ message }: { message: ChatMessage }) => (
  <article className="question">
    {message.context.length > 0 && <div className="chips">{message.context.map((c) => <Chip key={c.id} item={c} />)}</div>}
    <p>{message.text}</p>
    {message.withNotes && <span className="quiet">With your notes</span>}
  </article>
);

function AnswerText({ text }: { text: string }) {
  const paper = useWorkspace((s) => s.text);
  const pages = useWorkspace(pageCount);
  const { markdown, citations } = useMemo(() => linkCitations(text, paper, pages), [text, paper, pages]);
  return (
    <div className="prose">
      <Markdown
        remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[[rehypeKatex, { strict: false, throwOnError: false }]]}
        components={{
          a: ({ href, children }) => {
            const at = /^#cite-(\d+)$/.exec(href ?? '');
            const citation = at && citations[Number(at[1])];
            if (citation) return <Cite citation={citation} />;
            return <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>;
          },
          // Answers never load remote images.
          img: ({ alt }) => <>{alt}</>,
        }}
      >{markdown}</Markdown>
    </div>
  );
}

const CITE_TITLES = (c: Citation) => ({
  verified: `“${c.quote}”`,
  page: `Go to page ${c.page}`,
  moved: `Found on page ${c.page}: “${c.quote}”`,
  missing: `This quote was not found in the paper, so check page ${c.page} yourself: “${c.quote}”`,
  invalid: 'The paper has no such page.',
})[c.state];

function Cite({ citation: c }: { citation: Citation }) {
  const label = c.lastPage !== c.page ? `pp. ${c.page}–${c.lastPage}` : `p. ${c.page}`;
  return (
    <button className={`cite is-${c.state}`} title={CITE_TITLES(c)} disabled={c.state === 'invalid'} onClick={() => {
      const w = useWorkspace.getState();
      if (c.quads.length) w.jumpTo(c.quads); else w.goToPage(c.page - 1);
    }}>{label}{c.state === 'missing' && ' ?'}</button>
  );
}

function Answer({ message, last }: { message: ChatMessage; last: boolean }) {
  const { retry, streaming, status } = useAssistant();
  return (
    <article className="answer">
      {message.text && <AnswerText text={message.text} />}
      {message.pagesSent && <p className="quiet">This paper is too long to send whole. The model saw pages {ranges(message.pagesSent)}.</p>}
      {message.error && <p className={message.state === 'error' ? 'answer-error' : 'quiet'} role={message.state === 'error' ? 'alert' : undefined}>{message.error}</p>}
      {message.state === 'stopped' && <p className="quiet">Stopped</p>}
      <div className="answer-actions">
        {message.text && <button className="icon" title="Copy" aria-label="Copy answer" onClick={() => void copyText(message.text)}><Copy /></button>}
        {message.text && (
          <button className="icon" title="Put on the canvas as a note" aria-label="Put on the canvas as a note" onClick={() => {
            useTools.getState().setTool('select');
            noteFromText(message.text.replace(/\[\s*pp?\.?\s*([\d–—-]+)\s*:[^\]]*\]/g, '(p. $1)').trim());
            useUi.getState().toast('Added beside the page.');
          }}><StickyNote /></button>
        )}
        {last && status?.configured && !streaming && <button className="icon" title="Ask again" aria-label="Ask again" onClick={() => void retry(message)}><RotateCcw /></button>}
        {message.model && <span>{message.model}</span>}
      </div>
    </article>
  );
}

export function ranges(pages: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    const start = pages[i]!;
    while (pages[i + 1] === pages[i]! + 1) i++;
    parts.push(pages[i] === start ? `${start}` : `${start}–${pages[i]}`);
  }
  return parts.join(', ');
}

function Composer({ busy }: { busy: boolean }) {
  const s = useAssistant();
  const textReady = useWorkspace((w) => w.text !== null);
  const field = useRef<HTMLTextAreaElement>(null);
  const kinds = new Set(s.context.map((c) => c.kind));
  const suggestion = kinds.size === 1 ? EXPLAIN[[...kinds][0]!] : s.context.length > 1 ? 'How do these parts fit together?' : null;
  useEffect(() => { if (s.context.length) field.current?.focus({ preventScroll: true }); }, [s.context.length]);
  const send = () => void s.send(s.draft.trim() || (suggestion ?? ''));
  const several = s.context.length > 1 && kinds.size === 1;

  return (
    <div className="composer">
      {s.context.length > 0 && <div className="chips">{s.context.map((c) => <Chip key={c.id} item={c} onRemove={() => s.removeContext(c.id)} />)}</div>}
      {s.context.length > 0 && !s.draft && (
        <div className="starters">
          <button onClick={() => void s.send(suggestion!)}>{several ? 'Explain these' : s.context.length > 1 ? 'Connect these' : 'Explain this'}</button>
          {several && <button onClick={() => void s.send('Compare these parts. How do they relate, and do they agree?')}>Compare</button>}
          {!kinds.has('note') && <button onClick={() => void s.send('What assumptions or weak points are in this part?')}>Question it</button>}
        </div>
      )}
      <textarea
        ref={field} rows={2} value={s.draft} aria-label="Question" placeholder={s.context.length ? 'Ask about this part' : 'Ask about the paper'}
        onChange={(e) => s.setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!busy) send(); } }}
      />
      <div className="composer-row">
        <button className="icon" title="Capture a figure, table or equation (R)" aria-label="Capture a region" onClick={() => { useTools.getState().setTool('region'); useUi.getState().toast('Draw a box around the part you want to ask about.'); }}><Crop /></button>
        <label className="check"><input type="checkbox" checked={s.withNotes} onChange={(e) => s.setWithNotes(e.target.checked)} />Use my notes</label>
        {s.messages.length > 0 && !busy && (
          <button className="icon" title="Clear the conversation" aria-label="Clear the conversation" onClick={() => useUi.getState().show({
            kind: 'confirm', title: 'Clear this conversation?', body: 'The questions and answers in this workspace are deleted. Your notes stay.', action: 'Clear', danger: true, run: () => s.clear(),
          })}><Trash2 /></button>
        )}
        <span className="grow-space" />
        {busy
          ? <button className="send" aria-label="Stop" title="Stop" onClick={s.stop}><Square /></button>
          : <button className="send" aria-label="Send" title="Send" disabled={!textReady || (!s.draft.trim() && !suggestion)} onClick={send}><ArrowUp /></button>}
      </div>
    </div>
  );
}
