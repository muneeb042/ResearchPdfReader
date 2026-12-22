import { create } from 'zustand';
import type { ChatMessage, ContextItem, Id } from '../model/types';
import { newId } from '../model/types';
import { messages as store, settings } from '../db/repository';
import { AiError, accessCode, ask, fetchStatus } from '../ai/client';
import { choosePages, describeNotes } from '../ai/context';
import { HANDOFF, extensionPrompt, handoffPrompt, type HandoffApp } from '../ai/handoff';
import type { AiRequest, AiStatus, AiTurn } from '../ai/protocol';
import { shell } from '../platform/shell';
import { copyText } from '../ui/clipboard';
import { pageProse } from '../pdf/text';
import { useWorkspace } from './workspace';
import { useUi } from './ui';

interface AssistantState {
  status: AiStatus | null;
  /** Where questions go: the reader's own Claude or Gemini, or a model answering in this panel. */
  via: HandoffApp | 'here';
  /** Claude's desktop app has the extension and can read the library itself. */
  extension: boolean;
  load(): Promise<void>;
  setVia(via: AssistantState['via']): void;
  setExtension(on: boolean): void;
  /** Copies a waiting question again and opens the app it is meant for. */
  handOff(message: ChatMessage): Promise<void>;
  /** Files an answer that was copied from Claude or Gemini. */
  receive(message: ChatMessage, text: string): Promise<boolean>;
  workspaceId: Id | null;
  messages: ChatMessage[];
  context: ContextItem[];
  withNotes: boolean;
  draft: string;
  /** The answer being written, if any. */
  streaming: { workspaceId: Id; text: string } | null;
  check(): Promise<void>;
  setCode(code: string): Promise<void>;
  open(workspaceId: Id | null): Promise<void>;
  setDraft(draft: string): void;
  setWithNotes(on: boolean): void;
  addContext(item: ContextItem): void;
  addSelection(): boolean;
  removeContext(id: Id): void;
  send(question: string): Promise<void>;
  retry(message: ChatMessage): Promise<void>;
  stop(): void;
  clear(): Promise<void>;
}

let abort: AbortController | null = null;
let lastPrompt = '';
/** How much of the earlier conversation goes along with a new question. */
const HISTORY_TURNS = 12;
const HISTORY_IMAGES = 4;

export const useAssistant = create<AssistantState>((set, get) => {
  const remember = () => { const { via, extension } = get(); void settings.set('assistant', { via, extension }).catch(() => {}); };
  const persist = (message: ChatMessage) => store.put(message).catch(() => {
    useUi.getState().toast('This conversation could not be saved.', { tone: 'error' });
  });

  /** What a model needs to answer the last question: the paper, or the pages that matter most, and the talk so far. */
  const buildRequest = (history: ChatMessage[], maxChars: number): AiRequest | null => {
    const w = useWorkspace.getState();
    const question = history.at(-1)!;
    if (!w.session) return null;
    if (!w.text) { useUi.getState().toast('Still reading the paper. Try again in a moment.'); return null; }
    const { paper } = w.session;
    const pageCount = paper.pages.length;
    const prose = w.text.pages.map(pageProse);
    const mentioned = [...question.text.matchAll(/\b(?:page|pages|p\.|pp\.)\s*(\d+)/gi)].map((m) => Number(m[1]));
    const { pages, complete } = choosePages(
      prose, [question.text, ...question.context.map((c) => c.text)].join(' '),
      [...question.context.map((c) => c.page + 1), ...mentioned, w.page + 1], maxChars,
    );
    let images = HISTORY_IMAGES;
    const turns = history.slice(-HISTORY_TURNS).reverse().map((m): AiTurn => ({
      role: m.role, text: m.text,
      ...(m.role === 'user' && m.context.length ? {
        context: m.context.map(({ kind, page, text, image }) => ({ kind, page: page + 1, text, ...(image && images-- > 0 ? { image } : {}) })),
      } : {}),
      ...(m === question && m.withNotes ? { notes: describeNotes(w.annotations.values()) } : {}),
    })).reverse();
    while (turns[0]?.role === 'assistant') turns.shift();
    return { paper: { title: paper.title, authors: paper.authors, year: paper.year, pageCount }, pages, complete, turns };
  };

  const answer = async (history: ChatMessage[]) => {
    const question = history.at(-1)!;
    const { status } = get();
    if (!status?.configured) return;
    const request = buildRequest(history, status.maxChars);
    if (!request) return;
    const { pages, complete } = request;

    abort = new AbortController();
    const { signal } = abort;
    const workspaceId = question.workspaceId;
    set({ streaming: { workspaceId, text: '' } });
    let text = '';
    let ending: Partial<ChatMessage> = { state: 'done' };
    try {
      const stream = ask(request, signal);
      for (;;) {
        const step = await stream.next();
        if (step.done) {
          ending = { state: 'done', model: step.value.model, ...(step.value.note ? { error: step.value.note } : {}) };
          break;
        }
        text += step.value;
        set({ streaming: { workspaceId, text } });
      }
    } catch (error) {
      if (signal.aborted) ending = { state: 'stopped' };
      else ending = { state: 'error', error: error instanceof AiError ? error.message : 'The assistant stopped unexpectedly.' };
    }
    set({ streaming: null });
    if (!text && ending.state === 'stopped') return;
    const reply: ChatMessage = {
      id: newId(), workspaceId, role: 'assistant', text, context: [], withNotes: false, createdAt: Date.now(), state: 'done',
      ...(complete ? {} : { pagesSent: pages.map((p) => p.n) }), ...ending,
    };
    await persist(reply);
    if (get().workspaceId === workspaceId) set((s) => ({ messages: [...s.messages, reply] }));
  };

  return {
    status: null, via: 'claude', extension: false, workspaceId: null, messages: [], context: [], withNotes: false, draft: '', streaming: null,
    async load() {
      const saved = await settings.get<Pick<AssistantState, 'via' | 'extension'>>('assistant');
      if (saved) set({ via: saved.via, extension: saved.extension });
      // Opening the app doesn't wait for the network.
      void get().check().then(() => { if (!saved && get().status?.configured) set({ via: 'here' }); });
    },
    setVia(via) { set({ via }); remember(); },
    setExtension(extension) { set({ extension }); remember(); },
    async handOff(message) {
      const app = message.handoff;
      const { messages, extension } = get();
      const session = useWorkspace.getState().session;
      if (!app || !session) return;
      const direct = app === 'claude' && extension && !!shell()?.installClaudeExtension;
      const at = messages.indexOf(message);
      const history = messages.slice(0, at < 0 ? messages.length : at + 1).filter((m) => m.state !== 'error');
      const request = buildRequest(history, HANDOFF[app].maxChars);
      if (!request) return;
      const prompt = direct ? extensionPrompt(request, session.paper.id) : handoffPrompt(request);
      if (!request.complete && !direct && !message.pagesSent) {
        const sent = { ...message, pagesSent: request.pages.map((p) => p.n) };
        set((s) => ({ messages: s.messages.map((m) => (m.id === message.id ? sent : m)) }));
      }
      lastPrompt = prompt;
      if (!(await copyText(prompt, `Question copied. Paste it in ${HANDOFF[app].name}.`))) return;
      // Links into Claude's desktop app carry about 14,000 characters; past that, the copy is pasted.
      const link = direct ? `claude://claude.ai/new?q=${prompt.length < 12_000 ? encodeURIComponent(prompt) : ''}` : HANDOFF[app].url;
      const opened = window.open(link, '_blank');
      if (opened) opened.opener = null;
    },
    async receive(message, raw) {
      const text = raw.trim();
      if (!text) return false;
      if (text === lastPrompt.trim()) { useUi.getState().toast(`That is still your question. Copy the answer in ${HANDOFF[message.handoff!].name} first.`); return false; }
      const reply: ChatMessage = {
        id: newId(), workspaceId: message.workspaceId, role: 'assistant', text, context: [], withNotes: false, createdAt: Date.now(), state: 'done',
        model: `Pasted from ${HANDOFF[message.handoff!].name}`, ...(message.pagesSent ? { pagesSent: message.pagesSent } : {}),
      };
      await persist(reply);
      if (get().workspaceId === message.workspaceId) set((s) => ({ messages: [...s.messages, reply] }));
      return true;
    },
    async check() { set({ status: await fetchStatus() }); },
    async setCode(code) { accessCode.set(code); await get().check(); },
    async open(workspaceId) {
      if (get().workspaceId === workspaceId) return;
      abort?.abort();
      set({ workspaceId, messages: [], context: [], draft: '' });
      if (!workspaceId) return;
      const messages = await store.forWorkspace(workspaceId).catch(() => []);
      if (get().workspaceId === workspaceId) set({ messages });
    },
    setDraft: (draft) => set({ draft }),
    setWithNotes: (withNotes) => set({ withNotes }),
    addContext(item) {
      set((s) => ({ context: [...s.context.filter((c) => c.kind !== item.kind || c.text !== item.text || c.page !== item.page || c.kind === 'region'), item].slice(-8) }));
    },
    addSelection() {
      const { textSelection, setTextRange } = useWorkspace.getState();
      if (!textSelection) return false;
      get().addContext({ id: newId(), kind: 'text', page: textSelection.quads[0]!.page, text: textSelection.text, quads: textSelection.quads });
      setTextRange(null);
      return true;
    },
    removeContext: (id) => set((s) => ({ context: s.context.filter((c) => c.id !== id) })),
    async send(question) {
      const { workspaceId, streaming, context, withNotes, status, via } = get();
      const text = question.trim();
      if (!text || !workspaceId || streaming || (via === 'here' && !status?.configured)) return;
      if (!useWorkspace.getState().text) { useUi.getState().toast('Still reading the paper. Try again in a moment.'); return; }
      const message: ChatMessage = { id: newId(), workspaceId, role: 'user', text, context, withNotes, createdAt: Date.now(), state: 'done', ...(via === 'here' ? {} : { handoff: via }) };
      set((s) => ({ messages: [...s.messages, message], context: [], draft: '' }));
      // Copying and opening a window only work straight after the tap, so saving comes second.
      if (via !== 'here') { const handed = get().handOff(message); await persist(get().messages.find((m) => m.id === message.id) ?? message); return handed; }
      await persist(message);
      await answer(get().messages.filter((m) => m.state !== 'error'));
    },
    async retry(message) {
      const { messages, streaming } = get();
      if (streaming) return;
      const at = messages.indexOf(message);
      const earlier = messages.slice(0, at).filter((m) => m.state !== 'error');
      if (earlier.at(-1)?.role !== 'user') return;
      set({ messages: messages.filter((m) => m !== message) });
      await store.remove(message.id).catch(() => {});
      await answer(earlier);
    },
    stop: () => abort?.abort(),
    async clear() {
      const { workspaceId } = get();
      abort?.abort();
      if (workspaceId) await store.clear(workspaceId);
      set({ messages: [], context: [] });
    },
  };
});

useWorkspace.subscribe((s, old) => {
  const id = s.session?.workspace.id ?? null;
  if (id !== (old.session?.workspace.id ?? null)) void useAssistant.getState().open(id);
});
