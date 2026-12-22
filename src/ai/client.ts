import { ACCESS_HEADER, type AiEvent, type AiRequest, type AiStatus } from './protocol';

const CODE_KEY = 'paper-workspace:access-code';
export const accessCode = {
  get: () => { try { return localStorage.getItem(CODE_KEY) ?? ''; } catch { return ''; } },
  set: (code: string) => { try { localStorage.setItem(CODE_KEY, code); } catch { /* private mode */ } },
};

const headers = () => ({ 'content-type': 'application/json', ...(accessCode.get() ? { [ACCESS_HEADER]: encodeURIComponent(accessCode.get()) } : {}) });

export async function fetchStatus(): Promise<AiStatus> {
  const off = (reason: string): AiStatus => ({ configured: false, provider: '', model: '', reason, needsCode: false, codeOk: true, maxChars: 0 });
  try {
    const response = await fetch('/api/ai/status', { headers: headers() });
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) return off('The assistant server is not running. Start the app with “npm run dev” or “npm start”.');
    return (await response.json()) as AiStatus;
  } catch {
    return off('The assistant server could not be reached. Reading and notes still work.');
  }
}

export class AiError extends Error {}

/** Streams an answer. Yields text as it arrives and returns the closing event. */
export async function* ask(request: AiRequest, signal: AbortSignal): AsyncGenerator<string, AiEvent & { type: 'done' }> {
  let response: Response;
  try {
    response = await fetch('/api/ai/chat', { method: 'POST', headers: headers(), body: JSON.stringify(request), signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new AiError('The assistant server could not be reached.');
  }
  if (!response.ok || !response.body) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new AiError(body?.error ?? (response.status === 413 ? 'That question is too large for the server. Remove a captured region and try again.' : `The assistant server answered with an error (${response.status}).`));
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const frames = buffer.split('\n\n');
      buffer = frames.pop()!;
      for (const frame of frames) {
        const data = frame.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
        if (!data) continue;
        const event = JSON.parse(data) as AiEvent;
        if (event.type === 'text') yield event.text;
        else if (event.type === 'error') throw new AiError(event.message);
        else return event;
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  throw new AiError('The answer was cut off before it finished.');
}
