// Bundles the desktop app's own code, the icons, and the extension for Claude's desktop app.
import { build } from 'esbuild';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { strToU8, zipSync } from 'fflate';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
await mkdir('build', { recursive: true });

const shared = { bundle: true, platform: 'node', target: 'node22', minify: false, legalComments: 'none', logLevel: 'warning' };
await Promise.all([
  build({ ...shared, entryPoints: ['electron/main.ts'], outfile: 'dist-electron/main.cjs', format: 'cjs', external: ['electron'] }),
  build({ ...shared, entryPoints: ['electron/preload.ts'], outfile: 'dist-electron/preload.cjs', format: 'cjs', external: ['electron'] }),
  build({ ...shared, entryPoints: ['connector/server.ts'], outfile: 'build/connector/server.mjs', format: 'esm', banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" } }),
]);

const icon = await loadImage(await readFile('public/icon.svg'));
const canvas = createCanvas(512, 512);
canvas.getContext('2d').drawImage(icon, 0, 0, 512, 512);
const png = canvas.toBuffer('image/png');
await writeFile('build/icon.png', png);

const manifest = {
  manifest_version: '0.3',
  name: 'marginalia', display_name: 'Marginalia', version,
  description: 'Lets Claude read the papers and notes in your Marginalia library on this computer.',
  author: { name: 'Marginalia' },
  icon: 'icon.png',
  server: { type: 'node', entry_point: 'server.mjs', mcp_config: { command: 'node', args: ['${__dirname}/server.mjs'], env: {} } },
  tools: [
    { name: 'list_papers', description: 'Lists the papers in the library.' },
    { name: 'current_view', description: 'Says which paper and page are open, and what is selected.' },
    { name: 'read_paper', description: 'Gives the text of a paper by page.' },
    { name: 'search_papers', description: 'Finds a phrase in one paper or all of them.' },
    { name: 'read_notes', description: 'Gives your notes on a paper.' },
  ],
  compatibility: { platforms: ['win32', 'darwin'], runtimes: { node: '>=20' } },
};
await writeFile('build/marginalia.mcpb', zipSync({
  'manifest.json': strToU8(JSON.stringify(manifest, null, 2)), 'icon.png': png, 'server.mjs': await readFile('build/connector/server.mjs'),
}));
