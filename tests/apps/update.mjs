// Works in version 1.0.0 ("before"), then opens the same library in the version installed over it ("after").
import { _electron } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';

const [phase, exe, dir] = [process.argv[2], resolve(process.argv[3]), resolve(process.argv[4])];
await mkdir(dir, { recursive: true });
await mkdir('test-output', { recursive: true });
const app = await _electron.launch({ executablePath: exe, env: { ...process.env, MARGINALIA_TEST_DIR: dir } });
await app.evaluate(({ shell }) => { shell.openExternal = async () => {}; });
const page = await app.firstWindow();
page.setDefaultTimeout(15_000);
const version = await app.evaluate(({ app: a }) => a.getVersion());
const canvas = page.getByLabel('Paper canvas');
const record = async () => {
  const [folder] = await readdir(join(dir, 'library'));
  return JSON.parse(await readFile(join(dir, 'library', folder, 'marginalia.json'), 'utf8'));
};

if (phase === 'before') {
  assert.equal(version, '1.0.0');
  const pdf = await PDFDocument.create();
  pdf.setTitle('Read in version one');
  const font = await pdf.embedFont(StandardFonts.TimesRoman);
  for (let n = 1; n <= 4; n++) pdf.addPage([612, 792]).drawText(`Page ${n} of a paper read in the first version.`, { x: 72, y: 700, size: 14, font });
  await writeFile(join(dir, 'old.pdf'), await pdf.save());
  await page.getByTestId('import').first().setInputFiles(join(dir, 'old.pdf'));
  await canvas.waitFor({ timeout: 30_000 });
  await page.waitForTimeout(2000);
  const box = await canvas.boundingBox();
  await page.getByRole('button', { name: 'Pen', exact: true }).click();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 50, { steps: 8 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  if (!(await page.getByRole('tab', { name: 'Assistant' }).isVisible())) await page.getByRole('button', { name: 'Side panel' }).click();
  await page.getByRole('tab', { name: 'Assistant' }).click();
  await page.getByLabel('Question').fill('Kept from version one?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.waitForTimeout(3500);
  const r = await record();
  assert.deepEqual(r.annotations.map((a) => a.type), ['ink']);
  assert.ok(r.messages.length);
} else {
  assert.notEqual(version, '1.0.0');
  await canvas.waitFor({ timeout: 30_000 });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: 'test-output/windows-updated.png' });
  assert.equal(await page.getByRole('tab', { name: 'Assistant' }).count(), 0);
  await page.getByRole('button', { name: /^Remove page \d from the canvas$/ }).first().click();
  await page.waitForTimeout(3000);
  const r = await record();
  assert.deepEqual(r.annotations.map((a) => a.type), ['ink']);
  assert.ok(r.messages.length, 'the old conversation is still in the record');
  assert.equal(r.workspaces[0].removedPages.length, 1);
  assert.ok(!existsSync(join(dir, 'app', 'state.json')));
}
await app.close();
console.log(`${phase}: ${version} works.`);
