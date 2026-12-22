import type { AiStatus } from '../src/ai/protocol.js';

export type Provider = 'anthropic' | 'openai';

export interface AiConfig {
  provider: Provider;
  model: string;
  apiKey: string;
  baseUrl?: string;
  accessCode?: string;
  maxChars: number;
  maxOutputTokens: number;
}

type Env = Record<string, string | undefined>;
const read = (env: Env, key: string) => env[key]?.trim() || undefined;

const DEFAULT_MODEL = 'claude-sonnet-5-6';

/** Reads settings from environment variables on every request, so nothing is cached or logged. */
export function readConfig(env: Env): { config: AiConfig } | { reason: string } {
  const wanted = read(env, 'AI_PROVIDER')?.toLowerCase();
  if (wanted && wanted !== 'anthropic' && wanted !== 'openai') {
    return { reason: `AI_PROVIDER is “${wanted}”. Use “anthropic” or “openai”.` };
  }
  const provider: Provider = (wanted as Provider | undefined)
    ?? (read(env, 'ANTHROPIC_API_KEY') ? 'anthropic' : read(env, 'OPENAI_API_KEY') || read(env, 'OPENAI_BASE_URL') ? 'openai' : 'anthropic');
  const accessCode = read(env, 'ACCESS_CODE');
  const shared = {
    maxChars: positive(read(env, 'AI_MAX_PAPER_CHARS'), 400_000),
    maxOutputTokens: positive(read(env, 'AI_MAX_OUTPUT_TOKENS'), 16_000),
    ...(accessCode ? { accessCode } : {}),
  };
  const model = read(env, 'AI_MODEL');

  let config: AiConfig;
  if (provider === 'anthropic') {
    const apiKey = read(env, 'ANTHROPIC_API_KEY');
    if (!apiKey) return { reason: 'No API key is set on the server yet.' };
    const baseUrl = read(env, 'ANTHROPIC_BASE_URL');
    config = { ...shared, provider, apiKey, model: model ?? DEFAULT_MODEL, ...(baseUrl ? { baseUrl } : {}) };
  } else {
    const baseUrl = read(env, 'OPENAI_BASE_URL');
    // Local servers such as Ollama or vLLM usually need no key.
    const apiKey = read(env, 'OPENAI_API_KEY') ?? (baseUrl ? 'none' : undefined);
    if (!apiKey) return { reason: 'No API key is set on the server yet.' };
    if (!model) return { reason: 'AI_MODEL is not set. Name the model your provider should use.' };
    config = { ...shared, provider, apiKey, model, ...(baseUrl ? { baseUrl } : {}) };
  }
  // On a public address, a key without a code would let any visitor spend it.
  if (read(env, 'VERCEL') && !accessCode) {
    return { reason: 'An API key is set, but this site is public. Set ACCESS_CODE on the server as well, so only you can use the key.' };
  }
  return { config };
}

const positive = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};

export function describeStatus(env: Env, code: string | undefined): AiStatus {
  const result = readConfig(env);
  if ('reason' in result) return { configured: false, provider: '', model: '', reason: result.reason, needsCode: false, codeOk: true, maxChars: 0 };
  const { config } = result;
  return {
    configured: true, provider: config.provider, model: config.model, maxChars: config.maxChars,
    needsCode: !!config.accessCode, codeOk: codeMatches(config, code),
  };
}

export function codeMatches(config: AiConfig, code: string | undefined): boolean {
  if (!config.accessCode) return true;
  const a = config.accessCode, b = code ?? '';
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
