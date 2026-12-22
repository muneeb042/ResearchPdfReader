import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { ACCESS_HEADER, type AiContext, type AiEvent, type AiRequest, type AiTurn } from '../src/ai/protocol.js';
import { codeMatches, describeStatus, readConfig } from './config.js';
import { askModel, explainFailure } from './providers.js';

type Env = Record<string, string | undefined>;
const MAX_BODY = 24_000_000;

const decode = (value: string | undefined) => { try { return value ? decodeURIComponent(value) : undefined; } catch { return undefined; } };

/** The only server code: it holds the API key and passes questions to the model. Papers and notes are not stored here. */
export function createApp(env: Env, ask: typeof askModel = askModel) {
  const app = new Hono().basePath('/api');

  app.get('/ai/status', (c) => {
    c.header('cache-control', 'no-store');
    return c.json(describeStatus(env, decode(c.req.header(ACCESS_HEADER))));
  });

  app.post('/ai/chat', async (c) => {
    // Browsers send Origin on cross-site posts; another site must not be able to spend the key.
    const origin = c.req.header('origin');
    const host = c.req.header('x-forwarded-host') ?? c.req.header('host');
    if (origin && host && !sameSite(origin, host)) return c.json({ error: 'Requests from other sites are not allowed.' }, 403);
    if (!c.req.header('content-type')?.includes('application/json')) return c.json({ error: 'Expected JSON.' }, 415);

    const settings = readConfig(env);
    if ('reason' in settings) return c.json({ error: settings.reason }, 503);
    const { config } = settings;
    if (!codeMatches(config, decode(c.req.header(ACCESS_HEADER)))) return c.json({ error: 'The access code is missing or wrong.' }, 401);
    if (Number(c.req.header('content-length') ?? 0) > MAX_BODY) return c.json({ error: 'That question is too large. Remove a captured region and try again.' }, 413);

    const request = parseRequest(await c.req.json().catch(() => null), config.maxChars);
    if (typeof request === 'string') return c.json({ error: request }, 400);

    return streamSSE(c, async (stream) => {
      const abort = new AbortController();
      stream.onAbort(() => abort.abort());
      const send = (event: AiEvent) => stream.writeSSE({ data: JSON.stringify(event) });
      try {
        for await (const event of ask(config, request, abort.signal)) await send(event);
      } catch (error) {
        if (abort.signal.aborted) return;
        console.error('[assistant]', error instanceof Error ? `${error.name}: ${error.message}` : error);
        await send({ type: 'error', message: explainFailure(error, config) });
      }
    });
  });

  app.all('*', (c) => c.json({ error: 'Not found.' }, 404));
  return app;
}

function sameSite(origin: string, host: string) {
  try {
    const url = new URL(origin);
    // The dev server proxies from another local port.
    const local = (name: string) => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(name);
    return url.host === host || (local(url.hostname) && local(new URL(`http://${host}`).hostname));
  } catch { return false; }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Checks the request field by field. Returns a message when it can't be used. */
export function parseRequest(body: unknown, maxChars: number): AiRequest | string {
  if (!isObject(body) || !isObject(body.paper) || !Array.isArray(body.pages) || !Array.isArray(body.turns)) return 'The question was not in the expected form.';
  const pageCount = Number(body.paper.pageCount);
  if (!Number.isInteger(pageCount) || pageCount < 1) return 'The question was not in the expected form.';
  const pages = body.pages.flatMap((p) => (isObject(p) && Number.isInteger(p.n) && (p.n as number) >= 1 && (p.n as number) <= pageCount && typeof p.text === 'string' ? [{ n: p.n as number, text: p.text }] : []));
  if (pages.reduce((n, p) => n + p.text.length, 0) > maxChars * 1.05) return 'The paper is longer than this server allows. Reload the page and try again.';
  const turns = body.turns.flatMap((t): AiTurn[] => {
    if (!isObject(t) || (t.role !== 'user' && t.role !== 'assistant') || typeof t.text !== 'string' || !t.text.trim()) return [];
    const context = Array.isArray(t.context) ? t.context.slice(0, 8).flatMap((c) => (isObject(c) ? [{
      kind: (c.kind === 'region' || c.kind === 'note' ? c.kind : 'text') as AiContext['kind'],
      page: Number(c.page) || 0, text: text(c.text, 60_000),
      ...(typeof c.image === 'string' && c.image.startsWith('data:image/') ? { image: c.image } : {}),
    }] : [])) : [];
    return [{ role: t.role, text: text(t.text, 60_000), ...(context.length ? { context } : {}), ...(typeof t.notes === 'string' ? { notes: text(t.notes, 200_000) } : {}) }];
  });
  if (turns.at(-1)?.role !== 'user') return 'There was no question to answer.';
  return {
    paper: {
      title: text(body.paper.title, 500), pageCount,
      authors: Array.isArray(body.paper.authors) ? body.paper.authors.filter((a) => typeof a === 'string').slice(0, 100) : [],
      year: typeof body.paper.year === 'number' ? body.paper.year : null,
    },
    pages, complete: body.complete === true, turns,
  };
}
