// Drives the packaged Windows app the way a reader would. Run after `npm run desktop:installer`.
import { _electron } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';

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

step('remove a page and undo it');
const pages = () => page.locator('.page').evaluateAll((all) => all.map((p) => Number(p.dataset.page)).sort());
assert.equal(await page.getByRole('tab', { name: 'Assistant' }).count(), 0);
await page.getByRole('button', { name: 'Remove page 2 from the canvas' }).click();
await page.getByText('Page 2 removed from the canvas').waitFor();
assert.ok(!(await pages()).includes(2));
await page.keyboard.press('Control+z');
await page.waitForTimeout(300);
assert.ok((await pages()).includes(2));
await page.getByRole('button', { name: 'Remove pages' }).click();
await page.getByRole('menuitem', { name: 'Remove page 2' }).click();
await page.getByRole('button', { name: /1 removed/ }).waitFor();
await page.waitForTimeout(600);
await page.screenshot({ path: join(shots, 'windows-removed.png') });

step('export an annotated PDF');
await app.evaluate(({ session }, to) => { session.defaultSession.on('will-download', (_e, item) => item.setSavePath(to)); }, join(dir, 'export.pdf'));
await page.locator('header, [role=toolbar]').getByRole('button', { name: 'Export' }).first().click();
await page.getByRole('button', { name: 'Save PDF' }).click();
await page.waitForTimeout(4000);
const exported = await PDFDocument.load(await readFile(join(dir, 'export.pdf')));
assert.equal(exported.getPageCount(), 3);
assert.ok(exported.getPage(0).node.Annots()?.size() >= 1, 'the highlight is in the export');

step('files on disk');
await page.waitForTimeout(2500);
const [folder] = await readdir(join(dir, 'library'));
const record = JSON.parse(await readFile(join(dir, 'library', folder, 'marginalia.json'), 'utf8'));
assert.deepEqual(record.annotations.map((a) => a.type).sort(), ['ink', 'markup']);
assert.deepEqual(record.workspaces[0].removedPages, [1]);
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

step('the page is still off, and comes back with what was written on it');
assert.ok(!(await pages()).includes(2));
await page.getByRole('button', { name: /1 removed/ }).click();
await page.getByRole('menuitem', { name: 'Bring back page 2' }).click();
await page.waitForTimeout(300);
assert.ok((await pages()).includes(2));
await page.waitForTimeout(2500);
const after = JSON.parse(await readFile(join(dir, 'library', folder, 'marginalia.json'), 'utf8'));
assert.deepEqual(after.annotations.map((a) => [a.type, a.page]).sort(), [['ink', 1], ['markup', 0]]);

await app.close();
assert.deepEqual(problems, []);
console.log('The Windows app works.');
