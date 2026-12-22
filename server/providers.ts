import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import type { AiEvent, AiRequest, AiTurn } from '../src/ai/protocol.js';
import type { AiConfig } from './config.js';
import { systemPrompt, turnText } from '../src/ai/prompt.js';

const parseImage = (dataUrl: string) => {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  return match ? { type: match[1] as 'image/png' | 'image/jpeg' | 'image/webp', data: match[2]! } : null;
};
const imagesOf = (turn: AiTurn) => (turn.context ?? []).flatMap((c) => (c.image ? [c.image] : []));

async function* askAnthropic(config: AiConfig, request: AiRequest, signal: AbortSignal): AsyncGenerator<AiEvent> {
  const client = new Anthropic({ apiKey: config.apiKey, ...(config.baseUrl ? { baseURL: config.baseUrl } : {}) });
  const messages: Anthropic.MessageParam[] = request.turns.map((turn) => {
    const images = imagesOf(turn).map(parseImage).filter((i) => i !== null);
    if (turn.role === 'assistant' || !images.length) return { role: turn.role, content: turnText(turn) };
    return {
      role: 'user',
      content: [
        ...images.map((i): Anthropic.ImageBlockParam => ({ type: 'image', source: { type: 'base64', media_type: i.type, data: i.data } })),
        { type: 'text', text: turnText(turn) },
      ],
    };
  });
  const stream = client.messages.stream({
    model: config.model,
    max_tokens: config.maxOutputTokens,
    // The paper is the same for every question, so let the provider cache it.
    system: [{ type: 'text', text: systemPrompt(request), cache_control: { type: 'ephemeral' } }],
    messages,
  }, { signal });
  for await (const event of stream) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') yield { type: 'text', text: event.delta.text };
  }
  const final = await stream.finalMessage();
  if (final.stop_reason === 'refusal') { yield { type: 'error', message: 'The model declined to answer this question.' }; return; }
  yield {
    type: 'done', model: final.model,
    ...(final.stop_reason === 'max_tokens' ? { note: 'The answer reached the length limit and may be incomplete.' } : {}),
  };
}

/** Any server that speaks the OpenAI chat format: OpenAI, OpenRouter, Groq, vLLM, Ollama and others. */
async function* askOpenAi(config: AiConfig, request: AiRequest, signal: AbortSignal): AsyncGenerator<AiEvent> {
  const client = new OpenAI({ apiKey: config.apiKey, ...(config.baseUrl ? { baseURL: config.baseUrl } : {}) });
  const messages: OpenAI.ChatCompletionMessageParam[] = [
    { role: 'system', content: systemPrompt(request) },
    ...request.turns.map((turn): OpenAI.ChatCompletionMessageParam => {
      if (turn.role === 'assistant') return { role: 'assistant', content: turn.text };
      const images = imagesOf(turn);
      if (!images.length) return { role: 'user', content: turnText(turn) };
      return { role: 'user', content: [{ type: 'text', text: turnText(turn) }, ...images.map((url) => ({ type: 'image_url' as const, image_url: { url } }))] };
    }),
  ];
  const stream = await client.chat.completions.create({ model: config.model, messages, stream: true }, { signal });
  let model = config.model;
  let cut = false;
  for await (const chunk of stream) {
    model = chunk.model || model;
    const choice = chunk.choices[0];
    if (choice?.delta?.content) yield { type: 'text', text: choice.delta.content };
    if (choice?.finish_reason === 'length') cut = true;
  }
  yield { type: 'done', model, ...(cut ? { note: 'The answer reached the length limit and may be incomplete.' } : {}) };
}

export const askModel = (config: AiConfig, request: AiRequest, signal: AbortSignal) =>
  (config.provider === 'anthropic' ? askAnthropic : askOpenAi)(config, request, signal);

/** Says what went wrong in words the reader can act on. Provider details stay in the server log. */
export function explainFailure(error: unknown, config: AiConfig): string {
  const known = error instanceof Anthropic.APIError || error instanceof OpenAI.APIError ? error : null;
  const status = known?.status;
  const name = config.provider === 'anthropic' ? 'Anthropic' : config.baseUrl ? 'The model server' : 'OpenAI';
  if (status === 401 || status === 403) return `${name} rejected the API key. Check it in the server’s environment settings.`;
  if (status === 404) return `The model “${config.model}” was not found. Check AI_MODEL in the server’s environment settings.`;
  if (status === 402) return `${name} says the account is out of credit.`;
  if (status === 413) return 'The question and paper are too large for this model. Lower AI_MAX_PAPER_CHARS or attach fewer images.';
  if (status === 429) return `${name} is limiting requests on this key. Wait a little and try again.`;
  if (status === 400) return 'The model could not accept this request. The paper may be too long for it, or it may not read images. Lower AI_MAX_PAPER_CHARS or remove captured regions.';
  if (status && status >= 500) return `${name} is having trouble right now. Try again shortly.`;
  if (known) return `${name} could not be reached from the server.`;
  return 'The assistant stopped unexpectedly.';
}
