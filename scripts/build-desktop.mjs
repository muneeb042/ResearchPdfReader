// Bundles the desktop app's own code and the icon.
import { build } from 'esbuild';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

await mkdir('build', { recursive: true });

const shared = { bundle: true, platform: 'node', target: 'node22', minify: false, legalComments: 'none', logLevel: 'warning' };
await Promise.all([
  build({ ...shared, entryPoints: ['electron/main.ts'], outfile: 'dist-electron/main.cjs', format: 'cjs', external: ['electron'] }),
  build({ ...shared, entryPoints: ['electron/preload.ts'], outfile: 'dist-electron/preload.cjs', format: 'cjs', external: ['electron'] }),
]);

const icon = await loadImage(await readFile('public/icon.svg'));
const canvas = createCanvas(512, 512);
canvas.getContext('2d').drawImage(icon, 0, 0, 512, 512);
await writeFile('build/icon.png', canvas.toBuffer('image/png'));
