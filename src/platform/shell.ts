/**
 * What an installed app can do that a web page can't. In a plain browser there is no shell,
 * and everything below it still works from the browser's own storage.
 */
export interface Shell {
  kind: 'desktop' | 'ipad';
  /** Where the library folder is, in words the reader can follow. */
  folderName: string;
  /** Ids of the papers in the library folder. */
  list(): Promise<string[]>;
  /** Saves a paper as ordinary files. The PDF goes along only the first time. */
  write(id: string, title: string, files: { record: string; notes: string; pdf?: ArrayBuffer }): Promise<void>;
  read(id: string): Promise<{ record: string; pdf: ArrayBuffer } | null>;
  remove(id: string): Promise<void>;
  /** Shows the paper's file in the system's file manager. */
  showPdf?(id: string): Promise<void>;
  /** Tells Claude's extension what is on screen. */
  setCurrent?(current: Current | null): Promise<void>;
  /** Hands the bundled extension to Claude's desktop app. Resolves to a message when that fails. */
  installClaudeExtension?(): Promise<string>;
  /** Stores a key encrypted by the system. An empty key removes it. */
  saveKey?(provider: KeyProvider, key: string): Promise<void>;
  copyText?(text: string): Promise<void>;
  readText?(): Promise<string>;
  copyImage?(dataUrl: string): Promise<void>;
  saveFile?(data: Blob, name: string): Promise<void>;
}
export type KeyProvider = 'gemini' | 'anthropic';
export interface Current { paperId: string; page: number; selection: string }

declare global { interface Window { marginaliaDesktop?: Shell } }

const native = () => typeof window !== 'undefined' && !!(window as { Capacitor?: { isNativePlatform?(): boolean } }).Capacitor?.isNativePlatform?.();

let found: Shell | null = null;
export const shell = () => found;

/** Finds the shell once, before anything else starts. */
export async function connectShell(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (window.marginaliaDesktop) found = window.marginaliaDesktop;
  else if (native()) found = (await import('./ipad')).ipadShell();
}
/** Lets tests stand in for an installed app. */
export const useShell = (s: Shell | null) => { found = s; };
