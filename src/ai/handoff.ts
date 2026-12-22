import type { AiRequest } from './protocol';
import { ANSWER_RULES, systemPrompt, turnText } from './prompt';

/**
 * A Claude or Gemini plan can't be used from another app, even where signing in is offered. So the
 * question goes to the reader's own Claude or Gemini, where they are already signed in,
 * and the answer comes back by copy and paste to be checked against the paper.
 */
export type HandoffApp = 'claude' | 'gemini';
export const HANDOFF: Record<HandoffApp, { name: string; url: string; maxChars: number }> = {
  claude: { name: 'Claude', url: 'https://claude.ai/new', maxChars: 120_000 },
  // Gemini's message box takes far less than Claude's.
  gemini: { name: 'Gemini', url: 'https://gemini.google.com/app', maxChars: 22_000 },
};

export function handoffPrompt(request: AiRequest): string {
  const talk = request.turns.map((t) => `${t.role === 'user' ? 'Reader' : 'You'}: ${turnText(t)}`);
  const last = turnText(request.turns.at(-1)!);
  const earlier = talk.slice(0, -1).slice(-6);
  const picture = request.turns.at(-1)!.context?.some((c) => c.image) ? '\n\nThe reader is also pasting a picture of the region they mean.' : '';
  return `${systemPrompt(request)}${earlier.length ? `\n\nEarlier in this conversation:\n${earlier.join('\n\n')}` : ''}${picture}\n\nThe reader's question:\n${last}`;
}

/** Short enough for a link: Claude's desktop app reads the paper itself through the extension. */
export function extensionPrompt(request: AiRequest, paperId: string): string {
  return `Use the Marginalia extension to read the paper “${request.paper.title}” (paper id ${paperId}), then answer my question.\n\n${turnText(request.turns.at(-1)!)}\n\n${ANSWER_RULES}`;
}
