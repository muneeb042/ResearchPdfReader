/** Shapes shared by the browser and the server. The API key never appears in any of them. */
export interface AiStatus {
  configured: boolean;
  provider: string;
  model: string;
  /** Why the assistant is off, in words for the setup screen. */
  reason?: string;
  /** The server wants an access code with each request. */
  needsCode: boolean;
  codeOk: boolean;
  /** How many characters of paper text one question may carry. */
  maxChars: number;
}

export interface AiContext { kind: 'text' | 'region' | 'note'; page: number; text: string; image?: string }

export interface AiTurn { role: 'user' | 'assistant'; text: string; context?: AiContext[]; notes?: string }

export interface AiRequest {
  paper: { title: string; authors: string[]; year: number | null; pageCount: number };
  /** Page numbers start at 1. */
  pages: { n: number; text: string }[];
  /** False when only the most relevant pages of a long paper were sent. */
  complete: boolean;
  turns: AiTurn[];
}

export type AiEvent =
  | { type: 'text'; text: string }
  | { type: 'done'; model: string; note?: string }
  | { type: 'error'; message: string };

export const ACCESS_HEADER = 'x-access-code';
