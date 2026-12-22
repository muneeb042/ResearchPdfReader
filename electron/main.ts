import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, protocol, safeStorage, screen, session, shell, type IpcMainInvokeEvent } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { createApp } from '../server/app.js';
import { LibraryFolder, replace } from './folder.js';
import { envFor, type SavedKey } from './keys.js';

const SCHEME = 'marginalia';
const HOME = `${SCHEME}://app/`;
const pages = join(app.getAppPath(), 'dist');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.webmanifest': 'application/manifest+json',
};
const POLICY = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self' blob:", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "font-src 'self' data: blob:", "connect-src 'self' data: blob:", "object-src 'none'", "frame-src 'none'", "base-uri 'none'", "form-action 'none'",
].join('; ');

app.setName('Marginalia');
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);
// Tests keep their data apart from the reader's own.
if (process.env.MARGINALIA_TEST_DIR) app.setPath('userData', join(process.env.MARGINALIA_TEST_DIR, 'app'));

let window: BrowserWindow | null = null;
const data = (name: string) => join(app.getPath('userData'), name);
const root = process.env.MARGINALIA_TEST_DIR ? join(process.env.MARGINALIA_TEST_DIR, 'library') : join(app.getPath('documents'), 'Marginalia');
const library = new LibraryFolder(root, (path) => shell.trashItem(path));

async function savedKey(): Promise<SavedKey | null> {
  try { return JSON.parse(safeStorage.decryptString(await readFile(data('key.bin')))) as SavedKey; } catch { return null; }
}

async function serve(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.host !== 'app') return new Response(null, { status: 404 });
  if (url.pathname.startsWith('/api/')) return createApp(envFor(await savedKey())).fetch(request);
  const path = normalize(join(pages, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
  if (!path.startsWith(pages + sep)) return new Response(null, { status: 404 });
  try {
    return new Response(new Uint8Array(await readFile(path)), {
      headers: { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'content-security-policy': POLICY, 'x-content-type-options': 'nosniff' },
    });
  } catch { return new Response(null, { status: 404 }); }
}

/** Only the reader's browser and Claude's app are ever opened from here. */
function openOutside(address: string) {
  if (/^https:\/\//.test(address) || address.startsWith('claude://claude.ai/new?')) void shell.openExternal(address).catch(() => {
    if (window) void dialog.showMessageBox(window, { type: 'info', message: 'Claude’s Windows app is not installed.', detail: 'Install it from claude.ai/download, or turn off “Claude can open my papers” in the assistant.' });
  });
}

const isId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9-]{8,64}$/i.test(id);
function handle<A extends unknown[], R>(name: string, work: (...args: A) => R) {
  ipcMain.handle(name, (event: IpcMainInvokeEvent, ...args) => {
    if (!event.senderFrame?.url.startsWith(HOME)) throw new Error('Not allowed.');
    return work(...(args as A));
  });
}
const withId = (id: string) => { if (!isId(id)) throw new Error('Not a paper id.'); return id; };

/** Tells Claude's extension, which runs outside this app, where the papers are and which one is open. */
let current: unknown = null;
let stateWrite: Promise<unknown> = Promise.resolve();
const writeState = () => (stateWrite = stateWrite.then(() => replace(data('state.json'), JSON.stringify({ library: root, current }))).catch(() => {}));

function connect() {
  handle('list', () => library.list());
  handle('write', (id: string, title: string, files: { record: string; notes: string; pdf?: ArrayBuffer }) => library.write(withId(id), String(title), files));
  handle('read', (id: string) => library.read(withId(id)));
  handle('remove', (id: string) => library.remove(withId(id)));
  handle('showPdf', async (id: string) => {
    const dir = await library.find(withId(id));
    if (!dir) throw new Error('This paper is not in the library folder yet.');
    shell.showItemInFolder(join(dir, 'paper.pdf'));
  });
  handle('setCurrent', (value: { paperId: string; page: number; selection: string } | null) => { current = value; return writeState(); });
  handle('installClaudeExtension', () => shell.openPath(app.isPackaged ? join(process.resourcesPath, 'marginalia.mcpb') : join(app.getAppPath(), 'build', 'marginalia.mcpb')));
  handle('saveKey', async (provider: SavedKey['provider'], key: string) => {
    if (provider !== 'gemini' && provider !== 'anthropic') throw new Error('Unknown provider.');
    if (!key.trim()) return rm(data('key.bin'), { force: true });
    if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer can’t encrypt the key, so it was not saved.');
    await replace(data('key.bin'), safeStorage.encryptString(JSON.stringify({ provider, key: key.trim() })));
  });
  handle('copyText', (text: string) => clipboard.writeText(String(text)));
  handle('readText', () => clipboard.readText());
}

function savedBounds() {
  try {
    const b = JSON.parse(readFileSync(data('window.json'), 'utf8')) as Electron.Rectangle & { maximized: boolean };
    // A monitor may have been unplugged since.
    const area = screen.getDisplayMatching(b).workArea;
    const visible = b.x < area.x + area.width - 80 && b.x + b.width > area.x + 80 && b.y >= area.y - 10 && b.y < area.y + area.height - 80;
    return visible ? b : null;
  } catch { return null; }
}

function open() {
  const bounds = savedBounds();
  const win = new BrowserWindow({
    width: bounds?.width ?? 1440, height: bounds?.height ?? 900, ...(bounds ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: 420, minHeight: 480, show: false, backgroundColor: '#e4e8ec', title: 'Marginalia',
    webPreferences: { preload: join(app.getAppPath(), 'dist-electron', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  window = win;
  if (bounds?.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (event) => { if (!event.url.startsWith(HOME)) event.preventDefault(); });

  // The page asks to stay open while a change is still being saved. Give it a moment, then ask.
  let tries = 0;
  win.webContents.on('will-prevent-unload', (event) => {
    if (++tries <= 10) { setTimeout(() => { if (!win.isDestroyed()) win.close(); }, 300); return; }
    tries = 0;
    const leave = dialog.showMessageBoxSync(win, { type: 'warning', message: 'Your last change is not saved yet.', detail: 'If you close now, that change is lost.', buttons: ['Keep open', 'Close anyway'], defaultId: 0, cancelId: 0 }) === 1;
    if (leave) event.preventDefault();
  });
  win.on('close', () => {
    void replace(data('window.json'), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })).catch(() => {});
  });
  win.on('closed', () => { window = null; });
  void win.loadURL(HOME);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
  app.on('window-all-closed', () => app.quit());
  void app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    if (!existsSync(app.getPath('userData'))) await mkdir(app.getPath('userData'), { recursive: true });
    protocol.handle(SCHEME, serve);
    const allowed = new Set(['clipboard-read', 'clipboard-sanitized-write', 'persistent-storage', 'fullscreen']);
    session.defaultSession.setPermissionRequestHandler((_c, permission, done) => done(allowed.has(permission)));
    session.defaultSession.setPermissionCheckHandler((_c, permission) => allowed.has(permission));
    connect();
    await writeState();
    open();
  });
}
