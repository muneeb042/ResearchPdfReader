// Drives the packaged Windows app the way a reader would. Run after `npm run desktop:installer`.
import { _electron } from 'playwright-core';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { unzipSync } from 'fflate';

const exe = resolve(process.argv[2]);
const shots = resolve('test-output');
await mkdir(shots, { recursive: true });
const dir = await mkdtemp(join(tmpdir(), 'marginalia-app-'));
const env = { ...process.env, MARGINALIA_TEST_DIR: dir };

const pdf = await PDFDocument.create();
pdf.setTitle('A Sample Paper on Token Pruning');
const font = await pdf.embedFont(StandardFonts.TimesRoman);
for (let n = 1; n <= 4; n++) {
  const page = pdf.addPage([612, 792]);
  for (let i = 0; i < 30; i++) page.drawText(`Page ${n}, line ${i + 1}: visual tokens are pruned before the language model reads them.`, { x: 72, y: 700 - i * 16, size: 12, font });
}
const sample = join(dir, 'sample.pdf');
await writeFile(sample, await pdf.save());

const launch = async () => {
  const app = await _electron.launch({ executablePath: exe, env });
  // Nothing outside the app should open during a test.
  await app.evaluate(({ shell }) => { globalThis.opened = []; shell.openExternal = async (u) => { globalThis.opened.push(u); }; shell.openPath = async (p) => { globalThis.opened.push(p); return ''; }; });
  const page = await app.firstWindow();
  page.setDefaultTimeout(12_000);
  const problems = [];
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  return { app, page, problems };
};
const step = (name) => console.log(`- ${name}`);

let { app, page, problems } = await launch();
step('import a paper');
await page.getByTestId('import').first().setInputFiles(sample);
await page.getByLabel('Paper canvas').waitFor({ timeout: 30_000 });
await page.getByRole('button', { name: 'Two pages side by side' }).click();
await page.waitForTimeout(2500);
await page.screenshot({ path: join(shots, 'windows-open.png') });

step('highlight and handwrite');
const box = await page.getByLabel('Paper canvas').boundingBox();
const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
const drag = async (x, y, dx, dy) => { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 6 }); await page.mouse.move(x + dx, y + dy, { steps: 6 }); await page.mouse.up(); };
await page.getByRole('button', { name: 'Highlight text' }).click();
await drag(middle.x - box.width / 4 - 40, middle.y - 60, 120, 0);
await page.getByRole('button', { name: 'Pen', exact: true }).click();
await drag(middle.x + 60, middle.y + 60, 90, 40);
await page.getByRole('button', { name: 'Select', exact: true }).click();
await page.waitForTimeout(400);

step('ask in Claude and bring the answer back');
if (!(await page.getByRole('tab', { name: 'Assistant' }).isVisible())) await page.getByRole('button', { name: 'Side panel' }).click();
await page.getByRole('tab', { name: 'Assistant' }).click();
await page.getByLabel('Question').fill('What happens to visual tokens?');
await page.getByRole('button', { name: 'Send', exact: true }).click();
await page.getByRole('button', { name: 'Paste the answer' }).waitFor();
assert.deepEqual(await app.evaluate(() => globalThis.opened), ['https://claude.ai/new']);
const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
assert.match(copied, /visual tokens are pruned/);
assert.match(copied, /What happens to visual tokens\?/);
await app.evaluate(({ clipboard }) => clipboard.writeText('They are pruned [p. 2: "visual tokens are pruned before the language model"]. Invented [p. 1: "never in this paper"].'));
await page.getByRole('button', { name: 'Paste the answer' }).click();
await page.locator('.cite.is-verified').waitFor();
await page.locator('.cite.is-missing').waitFor();
await page.screenshot({ path: join(shots, 'windows-assistant.png') });

step('add the extension');
await page.getByRole('button', { name: 'Let Claude open my papers' }).click();
await page.getByText('Claude can open my papers').waitFor();
const extension = (await app.evaluate(() => globalThis.opened)).at(-1);
assert.match(extension, /marginalia\.mcpb$/);
await page.getByLabel('Question').fill('And the limits?');
await page.getByRole('button', { name: 'Send', exact: true }).click();
await page.waitForTimeout(500);
assert.match((await app.evaluate(() => globalThis.opened)).at(-1), /^claude:\/\/claude\.ai\/new\?q=Use%20the%20Marginalia%20extension/);

step('save a key, encrypted');
await page.locator('.where select').selectOption('here');
await page.getByLabel('Gemini key').fill('not-a-real-key');
await page.getByRole('button', { name: 'Save key' }).click();
await page.getByRole('button', { name: 'Remove key' }).waitFor();
assert.ok(!(await readFile(join(dir, 'app', 'key.bin'))).includes('not-a-real-key'));
await page.getByRole('button', { name: 'Remove key' }).click();
await page.getByRole('button', { name: 'Save key' }).waitFor();
await page.locator('.where select').selectOption('claude');

step('export an annotated PDF');
await app.evaluate(({ session }, to) => { session.defaultSession.on('will-download', (_e, item) => item.setSavePath(to)); }, join(dir, 'export.pdf'));
await page.locator('header, [role=toolbar]').getByRole('button', { name: 'Export' }).first().click();
await page.getByRole('button', { name: 'Save PDF' }).click();
await page.waitForTimeout(4000);
const exported = await PDFDocument.load(await readFile(join(dir, 'export.pdf')));
assert.ok(exported.getPage(0).node.Annots()?.size() >= 1, 'the highlight is in the export');

step('files on disk');
await page.waitForTimeout(2500);
const [folder] = await readdir(join(dir, 'library'));
const record = JSON.parse(await readFile(join(dir, 'library', folder, 'marginalia.json'), 'utf8'));
assert.deepEqual(record.annotations.map((a) => a.type).sort(), ['ink', 'markup']);
assert.equal(record.messages.length, 3);
assert.ok((await readFile(join(dir, 'library', folder, 'paper.pdf'))).equals(await readFile(sample)));

step('close and reopen');
await app.close();
assert.deepEqual(problems, []);
({ app, page, problems } = await launch());
await page.getByLabel('Paper canvas').waitFor({ timeout: 30_000 });
if (!(await page.getByRole('tab', { name: 'Notes' }).isVisible())) await page.getByRole('button', { name: 'Side panel' }).click();
await page.getByRole('tab', { name: 'Notes' }).click();
await page.locator('.entry').first().waitFor();
await page.waitForTimeout(2000);
await page.screenshot({ path: join(shots, 'windows-reopened.png') });

step('Claude’s side reads the open paper');
const connector = join(dir, 'server.mjs');
await writeFile(connector, unzipSync(await readFile(extension))['server.mjs']);
const child = execFile(process.execPath, [connector], { env: { ...process.env, MARGINALIA_DATA: join(dir, 'app') } });
let out = '';
child.stdout.on('data', (d) => { out += d; });
for (const m of [
  { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
  { method: 'notifications/initialized' },
  { id: 2, method: 'tools/call', params: { name: 'read_paper', arguments: { from_page: 2, to_page: 2 } } },
]) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
await new Promise((r) => setTimeout(r, 2500));
child.kill();
assert.match(out, /Page 2, line 1: visual tokens/);

await app.close();
assert.deepEqual(problems, []);
console.log('The Windows app works.');
