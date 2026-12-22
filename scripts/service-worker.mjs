// Writes the service worker that keeps the built app on the device, so it opens offline.
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';

const files = (await readdir('dist', { recursive: true, withFileTypes: true }))
  .filter((e) => e.isFile() && e.name !== 'sw.js')
  .map((e) => `${e.parentPath.replaceAll('\\', '/')}/${e.name}`.replace(/^dist/, ''))
  .sort();
const hash = createHash('sha256');
for (const f of files) hash.update(f).update(await readFile(`dist${f}`));
const list = ['/', ...files.filter((f) => f !== '/index.html')];

await writeFile('dist/sw.js', `const CACHE = 'marginalia-${hash.digest('hex').slice(0, 12)}';
const FILES = ${JSON.stringify(list)};
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((names) => Promise.all(names.filter((n) => n.startsWith('marginalia-') && n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') { e.respondWith(fetch(e.request).catch(() => caches.match('/'))); return; }
  e.respondWith(caches.match(url.pathname).then((hit) => hit || fetch(e.request)));
});
`);
console.log(`Service worker keeps ${list.length} files.`);
