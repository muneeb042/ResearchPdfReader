import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { samplePaper } from './setup';
import { createApp } from '../server/app';
import type { AiEvent, AiRequest } from '../src/ai/protocol';
import { db } from '../src/db/database';
import { useAssistant } from '../src/store/assistant';
import { useLibrary } from '../src/store/library';
import { useView } from '../src/store/view';
import { useWorkspace } from '../src/store/workspace';

/** The panel's own client talks to the real server code; only the model behind it is a stand-in. */
const seen: AiRequest[] = [];
let reply: (signal: AbortSignal) => AsyncGenerator<AiEvent>;
const a = () => useAssistant.getState();
let paperId: string;

beforeEach(async () => {
  seen.length = 0;
  const app = createApp({ ANTHROPIC_API_KEY: 'k' }, (_config, request, signal) => { seen.push(request); return reply(signal); });
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => app.request(url, init));
  useView.getState().setStage({ w: 1200, h: 800 });
  await useLibrary.getState().load();
  const [paper] = await useLibrary.getState().importFiles([new File([await samplePaper()], 'x.pdf', { type: 'application/pdf' })]);
  paperId = paper!.id;
  await useWorkspace.getState().openPaper(paperId);
  await vi.waitFor(() => { expect(useWorkspace.getState().text).not.toBeNull(); expect(a().workspaceId).not.toBeNull(); }, { timeout: 10_000 });
  await a().check();
  a().setVia('here');
});
afterEach(async () => {
  await useWorkspace.getState().closePaper(paperId);
  vi.unstubAllGlobals();
  await Promise.all(db.tables.map((t) => t.clear()));
});

it('sends the question with the paper and selections, streams the answer, and keeps it after reopening', async () => {
  reply = async function* () { yield { type: 'text', text: 'Tokens are ' }; yield { type: 'text', text: 'pruned [p. 2].' }; yield { type: 'done', model: 'stand-in' }; };
  a().addContext({ id: 'c1', kind: 'text', page: 1, text: 'first part' });
  a().addContext({ id: 'c2', kind: 'text', page: 3, text: 'second part' });
  await a().send('How do these relate?');
  expect(a().messages.map((m) => [m.role, m.text, m.state])).toEqual([['user', 'How do these relate?', 'done'], ['assistant', 'Tokens are pruned [p. 2].', 'done']]);
  expect(a().context).toEqual([]);
  expect(seen[0]!.pages).toHaveLength(6);
  expect(seen[0]!.turns[0]!.context!.map((c) => c.page)).toEqual([2, 4]);
  expect(seen[0]!.turns[0]!.notes).toBeUndefined();
  await useWorkspace.getState().closePaper(paperId);
  await useWorkspace.getState().openPaper(paperId);
  await vi.waitFor(() => expect(a().messages).toHaveLength(2));
});

it('includes notes only when asked', async () => {
  reply = async function* () { yield { type: 'text', text: 'ok' }; yield { type: 'done', model: 'm' }; };
  const w = useWorkspace.getState();
  w.commit([{ id: 'n', workspaceId: w.session!.workspace.id, type: 'note', kind: 'question', page: 0, z: 1, x: 700, y: 10, w: 190, h: 80, color: '#fff', opacity: 1, text: 'Why this dataset?', createdAt: 1, updatedAt: 1 } as never]);
  a().setWithNotes(true);
  await a().send('Answer my questions');
  expect(seen[0]!.turns[0]!.notes).toContain('Why this dataset?');
  a().setWithNotes(false);
});

it('shows a failure as a failure, and asking again replaces it', async () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  reply = async function* () { yield { type: 'text', text: 'half' }; throw new Error('boom'); };
  await a().send('Why?');
  const failed = a().messages.at(-1)!;
  expect(failed.state).toBe('error');
  expect(failed.error).toBeTruthy();
  reply = async function* () { yield { type: 'text', text: 'whole' }; yield { type: 'done', model: 'm' }; };
  await a().retry(failed);
  quiet.mockRestore();
  expect(a().messages.map((m) => m.text)).toEqual(['Why?', 'whole']);
  expect(await db.messages.count()).toBe(2);
});

it('stops when told to and keeps what was written', async () => {
  reply = async function* (signal) {
    yield { type: 'text', text: 'partial' };
    await new Promise<void>((r) => { signal.addEventListener('abort', () => r()); setTimeout(r, 1500); });
  };
  const sending = a().send('Long one');
  await vi.waitFor(() => expect(a().streaming?.text).toBe('partial'));
  a().stop();
  await sending;
  expect(a().messages.at(-1)).toMatchObject({ text: 'partial', state: 'stopped' });
});

it('hands a question to the reader’s own Claude or Gemini and files the answer that comes back', async () => {
  let copied = '';
  const opened: string[] = [];
  vi.stubGlobal('navigator', { clipboard: { writeText: async (t: string) => { copied = t; } } });
  vi.stubGlobal('window', { open: (url: string) => { opened.push(url); return null; } });
  a().setVia('gemini');
  a().addContext({ id: 'c1', kind: 'text', page: 1, text: 'chosen words' });
  await a().send('What does this mean?');
  expect(opened).toEqual(['https://gemini.google.com/app']);
  for (const part of ['chosen words', 'What does this mean?', '<page n="6">', 'short exact quote']) expect(copied).toContain(part);
  expect(seen).toHaveLength(0);
  const waiting = a().messages.at(-1)!;
  expect(waiting).toMatchObject({ role: 'user', handoff: 'gemini' });
  expect(await a().receive(waiting, copied)).toBe(false);
  expect(await a().receive(waiting, ' It means this [p. 2]. ')).toBe(true);
  expect(a().messages.at(-1)).toMatchObject({ role: 'assistant', text: 'It means this [p. 2].', model: 'Pasted from Gemini' });
  // A follow-up carries the talk so far.
  await a().send('And then?');
  expect(copied).toContain('It means this [p. 2].');
  expect(await db.messages.count()).toBe(3);
});
