import { test, expect, _electron as electron, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { evidenceDir } from './evidence';
const root = path.resolve('.'),
  folder = mkdtempSync(path.join(tmpdir(), 'enlumor-selection-assist-')),
  python = path.join(root, '.venv/Scripts/python.exe'),
  source = path.join(folder, 'Selection source.pdf');
execFileSync(python, [
  '-c',
  `import pymupdf as f;d=f.open()
p=d.new_page();p.insert_text((60,100),'Attention weights sum to one.');p.insert_text((60,150),'Unselected sentence stays local.')
d.save(${JSON.stringify(source)})`,
]);

async function selectSentence(page: Page) {
  await expect(page.locator('.textLayer span').first()).toBeVisible();
  await page.evaluate(() => {
    const span = [...document.querySelectorAll('.textLayer span')].find((s) => s.textContent?.includes('Attention'))!;
    const range = document.createRange();
    range.selectNodeContents(span);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document.querySelector('#viewerContainer')!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await expect(page.getByRole('toolbar', { name: '选区工具' })).toBeVisible();
}

test('translate and say simply send only the selection, after one confirmation per document', async () => {
  const requests: any[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = JSON.parse(raw);
    requests.push(body);
    const answer = /翻译/.test(body.messages[0].content) ? '注意力权重之和为一。' : '这些权重加起来正好是 1。';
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
        id: 'selection-local',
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
    await selectSentence(page);

    // First use in this document: show what would be sent, send nothing yet.
    await page.getByRole('toolbar', { name: '选区工具' }).getByRole('button', { name: '翻译', exact: true }).click();
    const card = page.getByRole('dialog', { name: '翻译' });
    await expect(card.getByLabel('将发送的内容')).toContainText('只发送下面这段选中的文字');
    await expect(card.getByLabel('将发送的内容')).toContainText('Local mock only');
    await expect(card.locator('blockquote')).toHaveText('Attention weights sum to one.');
    await page.waitForTimeout(200);
    expect(requests).toHaveLength(0);
    await page.screenshot({ path: path.join(evidenceDir('selection-assist'), 'confirm.png') });

    await card.getByRole('button', { name: '发送', exact: true }).click();
    await expect(card.getByLabel('翻译结果')).toHaveText('注意力权重之和为一。');
    await expect(card.getByLabel('已发送')).toContainText('已发送选中的 29 字');
    expect(requests).toHaveLength(1);
    const sent = JSON.stringify(requests[0].messages);
    expect(sent).toContain('Attention weights sum to one.');
    expect(sent).not.toContain('Unselected sentence');
    await page.screenshot({ path: path.join(evidenceDir('selection-assist'), 'translated.png') });

    // Same document: no second confirmation.
    await card.getByRole('button', { name: '关闭' }).click();
    await selectSentence(page);
    await page.getByRole('toolbar', { name: '选区工具' }).getByRole('button', { name: '讲简单', exact: true }).click();
    const plain = page.getByRole('dialog', { name: '讲简单' });
    await expect(plain.getByLabel('讲简单结果')).toHaveText('这些权重加起来正好是 1。');
    expect(requests).toHaveLength(2);
    expect(requests[1].messages[0].content).toMatch(/简单/);
    expect(JSON.stringify(requests[1].messages)).not.toContain('Unselected sentence');
    await page.keyboard.press('Escape');
    await expect(plain).toHaveCount(0);
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
