import { test, expect, _electron as electron } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { evidenceDir } from './evidence';
const root = path.resolve('.'),
  folder = mkdtempSync(path.join(tmpdir(), 'enlumor-bilingual-')),
  python = path.join(root, '.venv/Scripts/python.exe'),
  source = path.join(folder, 'Bilingual source.pdf');
execFileSync(python, [
  '-c',
  `import pymupdf as f;d=f.open()
for n in range(2):
 p=d.new_page();p.insert_text((60,100),'First passage on page '+str(n+1)+'.',fontsize=14);p.insert_text((60,300),'Second passage on page '+str(n+1)+'.',fontsize=14)
d.save(${JSON.stringify(source)})`,
]);

test('paragraph-by-paragraph: original and translation per passage, one page sent at a time after consent', async () => {
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const user: string = JSON.parse(raw).messages[1].content;
    requests.push(user);
    // Echo each numbered passage back as a "translation".
    const answer = [...user.matchAll(/⟦(\d+)⟧ ([^\n]+)/g)].map(([, n, text]) => `⟦${n}⟧ 译：${text}`).join('\n');
    res.setHeader('content-type', 'text/event-stream');
    res.end(
      'data: ' +
        JSON.stringify({ choices: [{ delta: { content: answer }, finish_reason: 'stop' }] }) +
        '\n\ndata: [DONE]\n\n',
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = 'http://127.0.0.1:' + (server.address() as any).port + '/v1';
  const app = await electron.launch({
    executablePath: process.env.ENLUMOR_TEST_APP,
    args: [...(process.env.ENLUMOR_TEST_APP ? [] : [root]), '--user-data-dir=' + path.join(folder, 'profile')],
    env: { ...process.env, ENLUMOR_PYTHON: python },
  });
  try {
    const page = await app.firstWindow();
    await page.evaluate(async (endpoint) => {
      await window.enlumor.saveAiProfile({
        id: 'bilingual-local',
        name: 'Local mock only',
        protocol: 'openai-chat',
        endpoint,
        model: 'gpt-4o-mini',
        maxOutputTokens: 1000,
        timeoutMs: 10000,
        parameters: {},
      });
    }, endpoint);
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, source);
    await page.getByRole('button', { name: '打开 PDF', exact: true }).first().click();
    await expect(page.locator('.textLayer span').first()).toBeVisible();

    await page.getByRole('button', { name: '逐段对照', exact: true }).click();
    const panel = page.getByRole('region', { name: '逐段对照' });
    await expect(panel.getByRole('button', { name: '定位第 2 段', exact: true })).toContainText(
      'Second passage on page 1',
    );
    await panel.getByRole('button', { name: '翻译本页', exact: true }).click();
    await expect(panel.getByLabel('将发送的内容')).toContainText('将发送第 1 页的 2 段文字');
    await expect(panel.getByLabel('将发送的内容')).toContainText('Local mock only');
    await page.waitForTimeout(300);
    expect(requests).toHaveLength(0);
    await panel.getByRole('button', { name: '发送', exact: true }).click();
    await expect(panel.getByLabel('第 2 段译文')).toHaveText('译：Second passage on page 1.');
    expect(requests).toHaveLength(1);
    expect(requests[0]).toContain('First passage on page 1.');
    expect(requests[0]).not.toContain('page 2');
    await page.screenshot({ path: path.join(evidenceDir('bilingual'), 'page-1.png') });

    // The panel follows the page; after consent a settled page is translated without asking.
    await page.getByLabel('跳转页码', { exact: true }).fill('2');
    await page.getByLabel('跳转页码', { exact: true }).press('Enter');
    await expect(panel.getByLabel('第 1 段译文')).toHaveText('译：First passage on page 2.');
    expect(requests).toHaveLength(2);
    expect(requests[1]).not.toContain('page 1');

    // Back to a page already translated: nothing is sent again.
    await page.getByLabel('跳转页码', { exact: true }).fill('1');
    await page.getByLabel('跳转页码', { exact: true }).press('Enter');
    await expect(panel.getByLabel('第 1 段译文')).toHaveText('译：First passage on page 1.');
    await page.waitForTimeout(1000);
    expect(requests).toHaveLength(2);

    await panel.getByRole('button', { name: '定位第 2 段', exact: true }).click();
    await expect(page.locator('.flash')).not.toHaveCount(0);
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
