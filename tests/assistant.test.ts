import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { samplePaper } from './setup';
import { createApp, parseRequest } from '../server/app';
import { readConfig } from '../server/config';
import { linkCitations } from '../src/ai/citations';
import { choosePages, describeNotes } from '../src/ai/context';
import { extractPaperText, type PaperText } from '../src/pdf/text';
import { openPdf } from '../src/pdf/pdfjs';
import type { AiEvent, AiRequest } from '../src/ai/protocol';

let paper: PaperText;
beforeAll(async () => { paper = await extractPaperText(await openPdf(await samplePaper())); });

const request: AiRequest = {
  paper: { title: 'T', authors: ['A'], year: 2026, pageCount: 2 }, complete: true,
  pages: [{ n: 1, text: 'one' }, { n: 2, text: 'two' }],
  turns: [{ role: 'user', text: 'Why?', context: [{ kind: 'text', page: 2, text: 'two' }, { kind: 'region', page: 1, text: '', image: 'data:image/png;base64,iVBORw0KGgo=' }], notes: '[p. 1] Note: x' }],
};
const post = (app: ReturnType<typeof createApp>, body: unknown, headers: Record<string, string> = {}) =>
  app.request('/api/ai/chat', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', host: 'app.test', ...headers } });
const events = async (r: Response) => (await r.text()).split('\n\n').filter(Boolean).map((f) => JSON.parse(f.replace(/^data: /, '')) as AiEvent);

describe('citations are checked against the paper', () => {
  const check = (s: string) => linkCitations(s, paper, 6).citations[0]!;
  it('accepts a real quote and finds it on the page', () => {
    const c = check('Shown by Smith [p. 2: "compression of visual tokens"].');
    expect(c.state).toBe('verified');
    expect(c.quads[0]!.page).toBe(1);
  });
  it('corrects the page when the quote is elsewhere', () => {
    expect(check('[p. 1: "column 2 on page 4"]')).toMatchObject({ state: 'moved', page: 4 });
  });
  it('flags invented quotes and impossible pages', () => {
    expect(check('[p. 2: "achieves 99.9% accuracy on ImageNet"]').state).toBe('missing');
    expect(check('[p. 40]').state).toBe('invalid');
  });
  it('links plain references and page ranges', () => {
    const { markdown, citations } = linkCitations('See [p. 3] and [pp. 4-5].', paper, 6);
    expect(markdown).toBe('See [p. 3](#cite-0) and [pp. 4–5](#cite-1).');
    expect(citations.map((c) => c.state)).toEqual(['page', 'page']);
  });
});

describe('context', () => {
  it('sends a short paper whole and picks relevant pages of a long one', () => {
    const pages = Array.from({ length: 40 }, (_, i) => `${i === 30 ? 'The ablation removes the pruning module. ' : ''}${'filler words here '.repeat(40)}`);
    expect(choosePages(pages, 'x', [], 1e6).complete).toBe(true);
    const some = choosePages(pages, 'What did the ablation of pruning show?', [12], 6000);
    expect(some.complete).toBe(false);
    expect(some.pages.map((p) => p.n)).toEqual(expect.arrayContaining([1, 12, 31]));
    expect(some.pages.reduce((n, p) => n + p.text.length, 0)).toBeLessThanOrEqual(6000);
  });
  it('describes notes with their pages', () => {
    expect(describeNotes([{ type: 'note', kind: 'criticism', page: 2, y: 1, text: 'Weak baseline', anchor: { page: 2, x: 0, y: 0, quote: 'q' } } as never])).toBe('[p. 3] Criticism: Weak baseline\n  About: “q”');
  });
});

describe('server', () => {
  it('explains the setup instead of answering when there is no key', async () => {
    const app = createApp({});
    expect(await (await app.request('/api/ai/status')).json()).toMatchObject({ configured: false, reason: expect.stringContaining('No API key') });
    expect((await post(app, request)).status).toBe(503);
  });
  it('never returns the key', async () => {
    const app = createApp({ ANTHROPIC_API_KEY: 'secret-value', ACCESS_CODE: 'open' });
    expect(await (await app.request('/api/ai/status')).text()).not.toMatch(/secret-value|"open"/);
  });
  it('requires the access code, and one must be set on a public host', async () => {
    const answer = vi.fn(async function* (): AsyncGenerator<AiEvent> { yield { type: 'done', model: 'm' }; });
    const app = createApp({ ANTHROPIC_API_KEY: 'k', ACCESS_CODE: 'sésame' }, answer);
    expect((await post(app, request)).status).toBe(401);
    expect((await post(app, request, { 'x-access-code': encodeURIComponent('sésame') })).status).toBe(200);
    expect(readConfig({ ANTHROPIC_API_KEY: 'k', VERCEL: '1' })).toHaveProperty('reason');
  });
  it('refuses other sites and malformed questions', async () => {
    const app = createApp({ ANTHROPIC_API_KEY: 'k' });
    expect((await post(app, request, { origin: 'https://evil.test' })).status).toBe(403);
    expect((await post(app, { turns: [] })).status).toBe(400);
    expect(parseRequest({ ...request, turns: [{ role: 'assistant', text: 'hi' }] }, 1000)).toBeTypeOf('string');
  });
});

/** A stand-in for the provider that speaks its wire format, to test our side of the call. */
async function provider(reply: (body: Record<string, unknown>, path: string) => { status?: number; chunks: string[] }) {
  const seen: { path: string; body: Record<string, unknown>; headers: Record<string, unknown> }[] = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const body = JSON.parse(raw) as Record<string, unknown>;
      seen.push({ path: req.url!, body, headers: req.headers });
      const { status = 200, chunks } = reply(body, req.url!);
      res.writeHead(status, { 'content-type': status === 200 ? 'text/event-stream' : 'application/json' });
      chunks.forEach((c) => res.write(c));
      res.end();
    });
  });
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => server.close() };
}

describe('provider wire formats', () => {
  it('streams from the Anthropic format with the paper cached and images attached', async () => {
    const e = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
    const p = await provider(() => ({ chunks: [
      e('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'test-model', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }),
      e('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
      e('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Because ' } }),
      e('content_block_delta', { index: 0, delta: { type: 'text_delta', text: '[p. 2: "two"]' } }),
      e('content_block_stop', { index: 0 }),
      e('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } }),
      e('message_stop', {}),
    ] }));
    const out = await events(await post(createApp({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: p.url, AI_MODEL: 'test-model' }), request));
    p.close();
    expect(out).toEqual([{ type: 'text', text: 'Because ' }, { type: 'text', text: '[p. 2: "two"]' }, { type: 'done', model: 'test-model' }]);
    const body = p.seen[0]!.body as { system: { text: string; cache_control: unknown }[]; messages: { content: { type: string; text?: string }[] }[] };
    expect(body.system[0]!.text).toContain('<page n="2">\ntwo');
    expect(body.system[0]!.cache_control).toBeTruthy();
    expect(body.messages[0]!.content.map((c) => c.type)).toEqual(['image', 'text']);
    expect(body.messages[0]!.content[1]!.text).toContain('<reader_notes>');
    expect(p.seen[0]!.headers.authorization === 'Bearer k').toBe(true);
  });
  it('streams from the OpenAI chat format', async () => {
    const chunk = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ id: '1', object: 'chat.completion.chunk', created: 1, model: 'local', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    const p = await provider(() => ({ chunks: [chunk({ role: 'assistant', content: 'Hello' }), chunk({}, 'length'), 'data: [DONE]\n\n'] }));
    const out = await events(await post(createApp({ AI_PROVIDER: 'openai', OPENAI_BASE_URL: `${p.url}/v1`, AI_MODEL: 'local' }), request));
    p.close();
    expect(p.seen[0]!.path).toBe('/v1/chat/completions');
    expect(out[0]).toEqual({ type: 'text', text: 'Hello' });
    expect(out[1]).toMatchObject({ type: 'done', model: 'local', note: expect.stringContaining('length limit') });
  });
  it('turns provider errors into plain words without leaking details', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const p = await provider(() => ({ status: 401, chunks: [JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key abc' } })] }));
    const [out] = await events(await post(createApp({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: p.url }), request));
    p.close(); quiet.mockRestore();
    expect(out).toEqual({ type: 'error', message: expect.stringContaining('rejected the API key') });
  });
});
