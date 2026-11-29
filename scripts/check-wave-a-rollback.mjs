import { build } from 'esbuild';
import { build as viteBuild } from 'vite';
import react from '@vitejs/plugin-react';
import { _electron as electron, expect } from '@playwright/test';
import { mkdirSync, mkdtempSync, cpSync, copyFileSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { copyAssets } from './assets.mjs';
const root = path.resolve('.'),
  sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const originals = JSON.parse(readFileSync('evidence/v04-wave-a/originals.json', 'utf8'));
// A partial manifest cannot establish original-app rollback: check every changed source path.
const sourceChanges = execFileSync('git', ['diff', '--name-status', 'a7ff6aa', 'HEAD', '--', 'src'], {
  encoding: 'utf8',
  windowsHide: true,
})
  .trim()
  .split('\n')
  .filter(Boolean)
  .map((line) => line.split('\t'));
const removedAdditions = ['src/renderer/reading-commands.ts'];
for (const [status, file] of sourceChanges) {
  if (status === 'M' && !originals.some((o) => o.target === file)) throw Error('Missing source original: ' + file);
  if (status === 'A' && !removedAdditions.includes(file)) throw Error('Unrestored added source: ' + file);
  if (!['M', 'A'].includes(status)) throw Error('Unsupported source change: ' + status);
}
const live = originals.map((o) => sha(o.target));
const base = path.join(root, '.cache/wave-a-rollback');
mkdirSync(base, { recursive: true });
const copy = mkdtempSync(path.join(base, 'run-'));
if (!copy.startsWith(base + path.sep)) throw Error('Unexpected rollback path');
cpSync('src', path.join(copy, 'src'), { recursive: true });
cpSync('python', path.join(copy, 'python'), { recursive: true });
for (const file of ['package.json', 'index.html']) copyFileSync(file, path.join(copy, file));
for (const o of originals) {
  if (sha(o.source) !== o.sha256) throw Error('Original hash mismatch');
  const target = path.resolve(copy, o.target);
  if (!target.startsWith(copy + path.sep)) throw Error('Unexpected target');
  mkdirSync(path.dirname(target), { recursive: true });
  copyFileSync(o.source, target);
  if (sha(target) !== o.sha256) throw Error('Restoration mismatch');
}
const newModule = path.join(copy, 'src/renderer/reading-commands.ts');
if (existsSync(newModule)) unlinkSync(newModule);
await build({
  entryPoints: [path.join(copy, 'src/main/index.ts'), path.join(copy, 'src/main/preload.ts')],
  outdir: path.join(copy, 'dist/main'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outExtension: { '.js': '.cjs' },
  external: ['electron'],
});
await viteBuild({
  configFile: false,
  root: copy,
  plugins: [react()],
  base: './',
  build: { outDir: path.join(copy, 'dist/renderer') },
});
copyAssets(path.join(copy, 'dist/renderer/pdf-assets'));
const source = path.join(copy, 'rollback-source.pdf');
execFileSync(path.join(root, '.venv/Scripts/python.exe'), [
  '-c',
  'import pymupdf as f;d=f.open();p=d.new_page();p.insert_text((60,100),"Wave A rollback original evidence");d.save(' +
    JSON.stringify(source) +
    ')',
]);
const app = await electron.launch({
  args: [copy, '--user-data-dir=' + path.join(copy, 'profile')],
  env: { ...process.env, ENLUMOR_PYTHON: path.join(root, '.venv/Scripts/python.exe') },
});
try {
  const page = await app.firstWindow();
  await page.getByRole('button', { name: '打开 PDF', exact: true }).first().waitFor();
  await app.evaluate(({ dialog }, source) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
  }, source);
  await page.getByRole('button', { name: '打开 PDF', exact: true }).first().click();
  await expect(page.locator('.textLayer span').first()).toBeVisible();
  await page.getByRole('button', { name: '打开 Cruise', exact: true }).click();
  await expect(page.getByLabel('Cruise 推进模式', { exact: true })).toBeVisible();
  await page.getByLabel('Cruise 推进模式', { exact: true }).selectOption('auto');
  await expect(page.getByLabel('Cruise 推进模式', { exact: true })).toHaveValue('auto');
  if (originals.some((o, i) => sha(o.target) !== live[i])) throw Error('Live source changed');
  console.log(
    'ROLLBACK: SOURCE_COVERAGE=PASS; ORIGINAL_HASHES=PASS; ORIGINAL_APP_START=PASS; PDF_READ=PASS; AUTO_OPTION_RESTORED=YES; LIVE_SOURCE_UNCHANGED=YES',
  );
} finally {
  await app.close();
}
