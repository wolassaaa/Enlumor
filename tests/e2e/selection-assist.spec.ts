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
p=d.new_page();p.insert_text((60,100),'Attention weights sum to one.');p.insert_text((60,150),'Unselected sentence stays local.');p.insert_text((60,200),'doi:10.1038/nature14539')
d.set_metadata({'title':'Deep learning','author':'Yann LeCun; Yoshua Bengio'})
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

test('translate, say simply and explain send only the selection, after one confirmation per document; ask AI hands it to Surfing', async () => {
  const requests: any[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = JSON.parse(raw);
    requests.push(body);
    const system = body.messages[0].content;
    const answer = /翻译/.test(system)
      ? '注意力权重之和为一。'
      : /只看这段看不出/.test(system)
        ? '这句说每一行注意力权重加起来是 1。'
        : '这些权重加起来正好是 1。';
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

    await selectSentence(page);
    await page.getByRole('toolbar', { name: '选区工具' }).getByRole('button', { name: '解释', exact: true }).click();
    const explain = page.getByRole('dialog', { name: '解释' });
    await expect(explain.getByLabel('解释结果')).toHaveText('这句说每一行注意力权重加起来是 1。');
    expect(requests).toHaveLength(3);
    expect(requests[2].messages[0].content).toMatch(/只看这段看不出/);
    expect(JSON.stringify(requests[2].messages)).not.toContain('Unselected sentence');
    await page.keyboard.press('Escape');

    // Ask AI sends nothing: it opens Surfing with the selection quoted and the default question selected.
    await selectSentence(page);
    await page.getByRole('toolbar', { name: '选区工具' }).getByRole('button', { name: '问 AI', exact: true }).click();
    const box = page.getByLabel('Surfing 随时提问');
    await expect(box).toHaveValue('关于第 1 页的这段原文：\n「Attention weights sum to one.」\n这段是什么意思？');
    await expect(box).toBeFocused();
    expect(await box.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe(
      '这段是什么意思？',
    );
    await page.waitForTimeout(200);
    expect(requests).toHaveLength(3);
    await page.screenshot({ path: path.join(evidenceDir('selection-assist'), 'ask-ai.png') });
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('quick citation: formats from the PDF, Crossref only after consent, and a note that carries the quote', async () => {
  const lookups: string[] = [];
  const crossref = createServer((req, res) => {
    lookups.push(req.url || '');
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        message: {
          type: 'journal-article',
          title: ['Deep learning'],
          author: [
            { family: 'LeCun', given: 'Yann' },
            { family: 'Bengio', given: 'Yoshua' },
            { family: 'Hinton', given: 'Geoffrey' },
          ],
          issued: { 'date-parts': [[2015]] },
          'container-title': ['Nature'],
          volume: '521',
          issue: '7553',
          page: '436-444',
          DOI: '10.1038/nature14539',
        },
      }),
    );
  });
  await new Promise<void>((r) => crossref.listen(0, '127.0.0.1', r));
  const app = await electron.launch({
    executablePath: process.env.ENLUMOR_TEST_APP,
    args: [...(process.env.ENLUMOR_TEST_APP ? [] : [root]), '--user-data-dir=' + path.join(folder, 'citation')],
    env: {
      ...process.env,
      ENLUMOR_PYTHON: python,
      ENLUMOR_CROSSREF_ORIGIN: 'http://127.0.0.1:' + (crossref.address() as any).port,
    },
  });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, source);
    await page.getByRole('button', { name: '打开 PDF', exact: true }).first().click();
    await selectSentence(page);
    await page.getByRole('toolbar', { name: '选区工具' }).getByRole('button', { name: '引用', exact: true }).click();
    const card = page.getByRole('dialog', { name: '引用' });
    await expect(card.getByLabel('带出处的引文', { exact: true })).toHaveText(
      '“Attention weights sum to one.”\n——LeCun 和 Bengio，《Deep learning》，第 1 页',
    );
    await expect(card.getByLabel('GB/T 7714', { exact: true })).toHaveText(
      'LECUN Y, BENGIO Y. Deep learning[J]. DOI: 10.1038/nature14539.',
    );
    expect(lookups).toHaveLength(0);

    await card.getByRole('button', { name: '用 DOI 补全', exact: true }).click();
    await expect(card.getByLabel('将发送给 Crossref 的内容')).toContainText('10.1038/nature14539');
    await expect(card.getByLabel('将发送给 Crossref 的内容')).toContainText('api.crossref.org');
    await page.waitForTimeout(200);
    expect(lookups).toHaveLength(0);
    await card.getByRole('button', { name: '查询', exact: true }).click();
    await expect(card.getByLabel('GB/T 7714', { exact: true })).toHaveText(
      'LECUN Y, BENGIO Y, HINTON G. Deep learning[J]. Nature, 2015, 521(7553): 436-444. DOI: 10.1038/nature14539.',
    );
    expect(lookups).toEqual(['/works/10.1038%2Fnature14539']);
    await expect(card.getByLabel('APA', { exact: true })).toContainText(
      '(2015). Deep learning. Nature, 521(7553), 436–444.',
    );
    await expect(card.getByLabel('BibTeX', { exact: true })).toContainText('@article{lecun2015deep,');
    await page.screenshot({ path: path.join(evidenceDir('selection-assist'), 'citation.png') });

    // The looked-up reference is kept for this document.
    await card.getByRole('button', { name: '关闭' }).click();
    await selectSentence(page);
    await page.getByRole('toolbar', { name: '选区工具' }).getByRole('button', { name: '引用', exact: true }).click();
    await expect(card.getByLabel('带出处的引文', { exact: true })).toContainText(
      'LeCun 等，《Deep learning》，2015，第 1 页',
    );
    expect(lookups).toHaveLength(1);

    await card.getByRole('button', { name: '引用到便签', exact: true }).click();
    await expect(page.getByLabel('便签内容', { exact: true })).toHaveValue(
      '“Attention weights sum to one.”\n——LeCun 等，《Deep learning》，2015，第 1 页',
    );
    await page.getByRole('button', { name: '保存便签', exact: true }).click();
    await expect(page.locator('.annotations')).toContainText('Deep learning');
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    crossref.closeAllConnections();
    await new Promise<void>((r) => crossref.close(() => r()));
  }
});
