/** Settings for the assistant's server code, made from a key the reader saved on this computer. */
export interface SavedKey { provider: 'gemini' | 'anthropic'; key: string }

export function envFor(saved: SavedKey | null): Record<string, string> {
  if (!saved?.key) return {};
  if (saved.provider === 'anthropic') return { AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: saved.key };
  return {
    AI_PROVIDER: 'openai', OPENAI_API_KEY: saved.key, AI_MODEL: 'gemini-flash-latest',
    OPENAI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
  };
}
