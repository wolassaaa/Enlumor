import { test, expect, _electron as electron, type Page, type ElectronApplication } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
const root = path.resolve('.'),
  folder = mkdtempSync(path.join(tmpdir(), 'enlumor-cruise-')),
  python = path.join(root, '.venv/Scripts/python.exe'),
  source = path.join(folder, 'Cruise source.pdf');
execFileSync(python, [
  '-c',
  `import pymupdf as f;d=f.open()
for n in range(2):
 p=d.new_page();p.insert_text((60,100),'Original evidence page '+str(n+1),fontsize=14);p.insert_text((60,180),'Second independent paragraph',fontsize=14)
d.save(${JSON.stringify(source)})`,
]);
test('Cruise streams current block only, valid reference, pause/manual takeover/cancel and exit preserve PDF', async () => {
  test.setTimeout(60000);
  const requests: any[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = JSON.parse(raw);
    requests.push(body);
    res.setHeader('content-type', 'text/event-stream');
    const b = JSON.parse(body.messages[1].content);
    res.write(
      'data: ' +
        JSON.stringify({
          choices: [{ delta: { content: 'Local fixture explanation [block:' + b.blockId + ']' }, finish_reason: null }],
        }) +
        '\n\n',
    );
    setTimeout(() => {
      if (!res.destroyed) {
        res.write(
          'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n',
        );
        res.end();
      }
    }, 250);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = 'http://127.0.0.1:' + (server.address() as any).port + '/v1',
    hash = () => createHash('sha256').update(readFileSync(source)).digest('hex'),
    before = hash();
  const app = await electron.launch({
    executablePath: process.env.ENLUMOR_TEST_APP,
    args: [
      ...(process.env.ENLUMOR_TEST_APP ? [] : [root]),
      '--legacy-editing',
      '--user-data-dir=' + path.join(folder, 'profile'),
    ],
    env: { ...process.env, ENLUMOR_PYTHON: python },
  });
  try {
    const page = await app.firstWindow();
    await page.evaluate(async (endpoint) => {
      const r = await window.enlumor.saveAiProfile({
        id: 'local',
        name: 'Local fixture',
        protocol: 'openai-chat',
        endpoint,
        model: 'fixture-model',
        parameters: {},
        maxOutputTokens: 100,
        timeoutMs: 5000,
      });
      if (!r.ok) throw Error(r.error.message);
    }, endpoint);
    await app.evaluate(({ dialog }, source) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
    }, source);
    await page.getByRole('button', { name: '打开 PDF', exact: true }).first().click();
    await expect(page.locator('.textLayer span').first()).toBeVisible();
    const invalid = await page.evaluate(async () => {
      const docs = await window.enlumor.listDocuments();
      if (!docs.ok) throw Error('docs');
      const d = docs.value[0];
      return new Promise<string>((resolve) => {
        const off = window.enlumor.onAiText((e) => {
          if (e.requestId === 'invalid-anchor') {
            off();
            resolve(e.code || e.type);
          }
        });
        void window.enlumor.startBlockExplanation({
          requestId: 'invalid-anchor',
          profileId: 'local',
          block: {
            id: 'invented',
            documentId: d.id,
            fingerprint: d.fingerprint,
            pageIndex: 0,
            quote: 'not in source',
            quads: [[60, 714, 180, 714, 60, 696, 180, 696]],
          },
        });
      });
    });
    expect(invalid).toBe('CRUISE_ANCHOR_INVALID');
    expect(requests).toHaveLength(0);
    await page.getByRole('button', { name: '打开 Cruise', exact: true }).click({ timeout: 2000 });
    await expect(page.getByLabel('Cruise 服务', { exact: true })).toContainText('Local fixture');
    await expect(page.locator('.cruise-panel')).toContainText('仅发送当前阅读块');
    expect(requests).toHaveLength(0);
    await page.getByRole('button', { name: '开始 Cruise', exact: true }).click();
    await expect(page.getByLabel('Cruise 解释', { exact: true })).toContainText('Local fixture explanation');
    await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('等待继续');
    expect(requests).toHaveLength(1);
    expect(JSON.parse(requests[0].messages[1].content).text).toContain('Original evidence page 1');
    expect(JSON.stringify(requests[0])).not.toContain('Second independent paragraph');
    await page.getByRole('button', { name: '返回当前原文', exact: true }).click();
    await expect(page.locator('.flash')).toHaveCount(1);
    await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('等待继续');
    await page.getByRole('button', { name: '暂停 Cruise', exact: true }).click();
    await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('已暂停');
    await page.getByRole('button', { name: '继续 Cruise', exact: true }).click();
    expect(requests).toHaveLength(1);
    await page.locator('#viewerContainer').dispatchEvent('wheel', { deltaY: 100 });
    await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('已暂停');
    await page.getByRole('button', { name: '略过当前块', exact: true }).click();
    await expect(page.getByLabel('Cruise 原文', { exact: true })).toContainText('Second independent paragraph');
    await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('等待继续');
    await page.getByRole('button', { name: '解释当前块', exact: true }).click();
    await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('正在解释');
    await page.getByRole('button', { name: '暂停 Cruise', exact: true }).click();
    await page.waitForTimeout(400);
    await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('已暂停');
    mkdirSync('evidence/cruise-control', { recursive: true });
    await page.screenshot({ path: 'evidence/cruise-control/cruise-active.png' });
    await page.getByRole('button', { name: '退出 Cruise', exact: true }).click();
    await expect(page.locator('.cruise-panel')).toHaveCount(0);
    await expect(page.locator('[data-testid="annotation-item"]')).toHaveCount(0);
    expect(hash()).toBe(before);
    mkdirSync('evidence/cruise-control', { recursive: true });
    await page.screenshot({ path: 'evidence/cruise-control/cruise.png' });
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
test('missing configuration guides settings and refreshes service after closing settings', async () => {
  const app = await electron.launch({
    executablePath: process.env.ENLUMOR_TEST_APP,
    args: [
      ...(process.env.ENLUMOR_TEST_APP ? [] : [root]),
      '--legacy-editing',
      '--user-data-dir=' + path.join(folder, 'no-profile'),
    ],
    env: { ...process.env, ENLUMOR_PYTHON: python },
  });
  try {
    await app.evaluate(({ dialog }, source) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
    }, source);
    const page = await app.firstWindow();
    await page.getByRole('button', { name: '打开 PDF', exact: true }).first().click();
    await expect(page.locator('.textLayer span').first()).toBeVisible();
    await page.getByRole('button', { name: '打开 Cruise', exact: true }).click();
    await page.getByRole('button', { name: '开始 Cruise', exact: true }).click();
    await expect(page.locator('.cruise-panel')).toContainText('请先在模型设置保存服务配置');
    await page.locator('.cruise-panel').getByRole('button', { name: '模型设置', exact: true }).click();
    await page.getByText('高级设置', { exact: true }).click();
    await page.getByLabel('配置名称', { exact: true }).fill('New local');
    await page.getByLabel('接口地址', { exact: true }).fill('http://127.0.0.1:9999/v1');
    await page.getByLabel('模型 ID', { exact: true }).fill('fixture');
    await page.getByRole('button', { name: '保存配置', exact: true }).click();
    await expect(page.getByText('配置已保存', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByLabel('Cruise 服务', { exact: true })).toContainText('New local');
    await expect(page.getByLabel('Cruise 解释', { exact: true })).toContainText('尚无解释');
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  }
});
test('manual Cruise stays on saved block beyond 20 seconds; foreground pause and legacy auto restart never request on their own', async () => {
  test.setTimeout(60000);
  let calls = 0;
  const server = createServer(async (req, res) => {
    for await (const _c of req) {
    }
    calls++;
    res.setHeader('content-type', 'text/event-stream');
    res.end(
      'data: ' +
        JSON.stringify({ choices: [{ delta: { content: 'Saved fixture ' + calls }, finish_reason: 'stop' }] }) +
        '\n\ndata: [DONE]\n\n',
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = 'http://127.0.0.1:' + (server.address() as any).port + '/v1',
    before = createHash('sha256').update(readFileSync(source)).digest('hex');
  const launch = () =>
    electron.launch({
      executablePath: process.env.ENLUMOR_TEST_APP,
      args: [
        ...(process.env.ENLUMOR_TEST_APP ? [] : [root]),
        '--legacy-editing',
        '--user-data-dir=' + path.join(folder, 'resume'),
      ],
      env: { ...process.env, ENLUMOR_PYTHON: python },
    });
  let app = await launch();
  try {
    let page = await app.firstWindow();
    await page.evaluate(async (endpoint) => {
      await window.enlumor.saveAiProfile({
        id: 'local',
        name: 'Local fixture',
        protocol: 'openai-chat',
        endpoint,
        model: 'model-before',
        parameters: {},
        maxOutputTokens: 100,
        timeoutMs: 5000,
      });
    }, endpoint);
    await app.evaluate(({ dialog }, source) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
    }, source);
    await page.getByRole('button', { name: '打开 PDF', exact: true }).first().click();
    await expect(page.locator('.textLayer span').first()).toBeVisible();
    await page.getByRole('button', { name: '打开 Cruise', exact: true }).click();
    await page.getByRole('button', { name: '开始 Cruise', exact: true }).click();
    await expect(page.getByLabel('Cruise 解释', { exact: true })).toContainText('Saved fixture 1');
    await expect(page.getByLabel('Cruise 保存状态', { exact: true })).toHaveText('已保存');
    await app.evaluate(({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows()[0];
      main.setAlwaysOnTop(true);
      main.focus();
    });
    await expect
      .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFocused()))
      .toBe(true);
    if ((await page.getByLabel('Cruise 状态', { exact: true }).textContent()) === '已暂停')
      await page.getByRole('button', { name: '继续 Cruise', exact: true }).click();
    await expect(page.getByLabel('Cruise 推进模式', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Cruise 节奏', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Cruise 倒计时', { exact: true })).toHaveCount(0);
    await expect(page.locator('.cruise-panel')).not.toContainText('自动推进');
    const quote = await page.getByLabel('Cruise 原文', { exact: true }).textContent();
    await page.waitForTimeout(21050);
    expect(calls).toBe(1);
    await expect(page.getByLabel('Cruise 原文', { exact: true })).toHaveText(quote!);
    await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('等待继续');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setAlwaysOnTop(false));
    const coverId = await app.evaluate(async ({ BrowserWindow }) => {
      const cover = new BrowserWindow({ width: 260, height: 160, show: true });
      await cover.loadURL('about:blank');
      cover.focus();
      return cover.id;
    });
    await expect
      .poll(() =>
        app.evaluate(({ BrowserWindow }, coverId) => {
          const main = BrowserWindow.getAllWindows().find((w) => w.id !== coverId)!;
          return { focused: main.isFocused(), visible: main.isVisible() };
        }, coverId),
      )
      .toEqual({ focused: false, visible: true });
    await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('已暂停');
    await app.evaluate(({ BrowserWindow }, coverId) => {
      BrowserWindow.fromId(coverId)?.close();
      BrowserWindow.getAllWindows()[0].focus();
    }, coverId);
    await page.getByRole('button', { name: '继续 Cruise', exact: true }).click();
    expect(calls).toBe(1);
    await page.getByRole('button', { name: '继续 Cruise', exact: true }).click();
    await expect(page.getByLabel('Cruise 解释', { exact: true })).toContainText('Saved fixture 2');
    await page.getByRole('button', { name: '暂停 Cruise', exact: true }).click();
    await expect(page.getByLabel('Cruise 保存状态', { exact: true })).toHaveText('已保存');
    const original = await page.evaluate(async () => {
      const docs = await window.enlumor.listDocuments();
      if (!docs.ok) throw Error('docs');
      const id = docs.value[0].id,
        session = await window.enlumor.getCruiseSession(id);
      if (!session.ok || !session.value?.block) throw Error('session');
      const saved = await window.enlumor.applyAnnotationChange({
        documentId: id,
        upserts: [
          {
            ...session.value.block,
            id: 'keep-legacy-annotation',
            type: 'highlight',
            author: 'user',
            color: '#f4cf58',
            note: 'Keep me',
          },
        ],
        deletes: [],
      });
      if (!saved.ok) throw Error('annotation');
      return { id, results: session.value.results, annotations: saved.value.annotations };
    });
    await app.evaluate(({ app }) => app.exit(0));
    const db = new DatabaseSync(path.join(folder, 'resume', 'workspace.sqlite'));
    const row = db.prepare('SELECT payload FROM cruise_sessions WHERE documentId=?').get(original.id)!;
    const legacy = { ...JSON.parse(row.payload as string), mode: 'auto', pace: 'slow', status: 'finished' };
    db.prepare('UPDATE cruise_sessions SET payload=? WHERE documentId=?').run(JSON.stringify(legacy), original.id);
    db.close();
    app = await launch();
    page = await app.firstWindow();
    await expect(page.locator('.textLayer span').first()).toBeVisible();
    await page.getByRole('button', { name: '打开 Cruise', exact: true }).click();
    await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('已暂停');
    await expect(page.getByLabel('Cruise 原文', { exact: true })).toContainText('Second independent paragraph');
    await expect(page.getByLabel('Cruise 解释', { exact: true })).toContainText('Saved fixture 2');
    await expect(page.locator('.cruise-panel')).toContainText('model-before');
    await expect(page.getByLabel('Cruise 保存状态', { exact: true })).toHaveText('已保存');
    await page.waitForTimeout(1000);
    expect(calls).toBe(2);
    const restored = await page.evaluate(async (id) => {
      const session = await window.enlumor.getCruiseSession(id),
        annotations = await window.enlumor.getAnnotations(id);
      if (!session.ok || !annotations.ok) throw Error('restore');
      return { session: session.value, annotations: annotations.value };
    }, original.id);
    expect(restored.session).toMatchObject({ mode: 'manual', status: 'paused', results: original.results });
    expect(restored.annotations).toEqual(original.annotations);
    await page.getByRole('button', { name: '后退一个块', exact: true }).click();
    await expect(page.getByLabel('Cruise 解释', { exact: true })).toContainText('Saved fixture 1');
    expect(calls).toBe(2);
    expect(createHash('sha256').update(readFileSync(source)).digest('hex')).toBe(before);
    mkdirSync('evidence/v04-wave-a', { recursive: true });
    await page.screenshot({ path: 'evidence/v04-wave-a/A2-manual-legacy-restored.png' });
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
test('scan pages can be skipped sequentially without a fake block or navigation loop', async () => {
  const scan = path.join(folder, 'two scans then text.pdf');
  execFileSync(python, [
    '-c',
    `import pymupdf as f;d=f.open();d.new_page();d.new_page();p=d.new_page();p.insert_text((60,100),'Reached actual third page');d.save(${JSON.stringify(scan)})`,
  ]);
  const app = await electron.launch({
    executablePath: process.env.ENLUMOR_TEST_APP,
    args: [
      ...(process.env.ENLUMOR_TEST_APP ? [] : [root]),
      '--legacy-editing',
      '--user-data-dir=' + path.join(folder, 'scan-skip'),
    ],
    env: { ...process.env, ENLUMOR_PYTHON: python },
  });
  try {
    await app.evaluate(({ dialog }, source) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
    }, scan);
    const page = await app.firstWindow();
    await page.getByRole('button', { name: '打开 PDF', exact: true }).first().click();
    await expect(page.getByLabel('跳转页码', { exact: true })).toBeEnabled();
    await page.getByRole('button', { name: '打开 Cruise', exact: true }).click();
    await page.getByRole('button', { name: '开始 Cruise', exact: true }).click();
    await expect(page.locator('.cruise-panel')).toContainText('当前页没有可用文字块');
    await page.getByRole('button', { name: '略过当前块', exact: true }).click();
    await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('等待继续');
    await page.getByRole('button', { name: '略过当前块', exact: true }).click();
    await expect(page.getByLabel('Cruise 原文', { exact: true })).toContainText('Reached actual third page', {
      timeout: 2500,
    });
    await expect(page.getByLabel('跳转页码', { exact: true })).toHaveValue('3');
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  }
});

for (const failure of ['empty', '429', 'truncated', 'timeout'] as const)
  test(`Cruise ${failure} stays incomplete; manual retry saves one result and preserves annotations/source`, async () => {
    let calls = 0;
    const server = createServer(async (req, res) => {
      for await (const _ of req) {
      }
      calls++;
      if (calls === 1 && failure === '429') {
        res.writeHead(429);
        res.end('private fixture diagnostic');
        return;
      }
      res.setHeader('content-type', 'text/event-stream');
      if (calls === 1) {
        if (failure === 'empty') {
          res.end('data: [DONE]\n\n');
          return;
        }
        res.write('data: {"choices":[{"delta":{"content":"Partial fixture"}}]}\n\n');
        if (failure === 'truncated') res.end();
        return;
      }
      res.end(
        'data: {"choices":[{"delta":{"content":"Recovered fixture"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      );
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const endpoint = 'http://127.0.0.1:' + (server.address() as any).port + '/v1',
      before = createHash('sha256').update(readFileSync(source)).digest('hex');
    const app = await electron.launch({
      executablePath: process.env.ENLUMOR_TEST_APP,
      args: [
        ...(process.env.ENLUMOR_TEST_APP ? [] : [root]),
        '--legacy-editing',
        '--user-data-dir=' + path.join(folder, 'recovery-' + failure),
      ],
      env: { ...process.env, ENLUMOR_PYTHON: python },
    });
    try {
      const page = await app.firstWindow();
      await page.evaluate(async (endpoint) => {
        const r = await window.enlumor.saveAiProfile({
          id: 'local',
          name: 'Recovery fixture',
          protocol: 'openai-chat',
          endpoint,
          model: 'fixture-model',
          parameters: {},
          maxOutputTokens: 100,
          timeoutMs: 500,
        });
        if (!r.ok) throw Error(r.error.message);
      }, endpoint);
      await app.evaluate(({ dialog }, source) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
      }, source);
      await page.getByRole('button', { name: '打开 PDF', exact: true }).first().click();
      await expect(page.locator('.textLayer span').first()).toBeVisible();
      await page.getByRole('button', { name: '打开 Cruise', exact: true }).click();
      await page.getByRole('button', { name: '开始 Cruise', exact: true }).click();
      await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('解释未完成');
      const code = failure === '429' ? 'AI_HTTP_429' : failure === 'timeout' ? 'AI_TIMEOUT' : 'AI_INCOMPLETE';
      await expect(page.locator('.cruise-panel [role="alert"]')).toContainText(code);
      expect(calls).toBe(1);
      await expect(page.getByLabel('Cruise 保存状态', { exact: true })).toHaveText('已保存');
      const original = await page.evaluate(async () => {
        const docs = await window.enlumor.listDocuments();
        if (!docs.ok) throw Error('docs');
        const id = docs.value[0].id;
        const saved = await window.enlumor.getCruiseSession(id);
        if (!saved.ok || !saved.value?.block) throw Error('session');
        if (Object.keys(saved.value.results).length) throw Error('incomplete answer cached');
        const annotation = {
          ...saved.value.block,
          id: 'user-fixture',
          type: 'highlight' as const,
          author: 'user' as const,
          color: '#f4cf58',
          note: 'Retain existing user annotation',
        };
        const result = await window.enlumor.applyAnnotationChange({
          documentId: id,
          upserts: [annotation],
          deletes: [],
        });
        if (!result.ok) throw Error(result.error.message);
        return { id, annotations: result.value.annotations };
      });
      await page.getByRole('button', { name: '解释当前块', exact: true }).click();
      await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('等待继续');
      await expect(page.getByLabel('Cruise 解释', { exact: true })).toHaveText('Recovered fixture');
      await expect(page.getByLabel('Cruise 保存状态', { exact: true })).toHaveText('已保存');
      expect(calls).toBe(2);
      const final = await page.evaluate(async (id) => {
        const session = await window.enlumor.getCruiseSession(id),
          annotations = await window.enlumor.getAnnotations(id);
        if (!session.ok || !session.value || !annotations.ok) throw Error('snapshot');
        return { results: session.value.results, annotations: annotations.value };
      }, original.id);
      expect(Object.values(final.results).map((r) => r.text)).toEqual(['Recovered fixture']);
      expect(final.annotations).toEqual(original.annotations);
      await page.getByRole('button', { name: '暂停 Cruise', exact: true }).click();
      await page.getByRole('button', { name: '继续 Cruise', exact: true }).click();
      await expect(page.getByLabel('Cruise 解释', { exact: true })).toHaveText('Recovered fixture');
      expect(calls).toBe(2);
      expect(createHash('sha256').update(readFileSync(source)).digest('hex')).toBe(before);
      mkdirSync('evidence/v04-wave-a', { recursive: true });
      await page.screenshot({ path: `evidence/v04-wave-a/a1-${failure}-recovered.png` });
    } finally {
      await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

// A wrong follow-up route, missing cancellation, or a cache write must break these real Electron/HTTP fixtures.
async function followUpFixture(
  name: string,
  respond: (data: any, res: any) => void,
  run: (page: Page, app: ElectronApplication, requests: any[], before: string) => Promise<void>,
  timeout = 5000,
) {
  const requests: any[] = [];
  const before = createHash('sha256').update(readFileSync(source)).digest('hex');
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = JSON.parse(raw),
      data = JSON.parse(body.messages[1].content);
    requests.push(data);
    res.setHeader('content-type', 'text/event-stream');
    respond(data, res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = 'http://127.0.0.1:' + (server.address() as any).port + '/v1';
  const app = await electron.launch({
    executablePath: process.env.ENLUMOR_TEST_APP,
    args: [
      ...(process.env.ENLUMOR_TEST_APP ? [] : [root]),
      '--legacy-editing',
      '--user-data-dir=' + path.join(folder, 'follow-up-' + name),
    ],
    env: { ...process.env, ENLUMOR_PYTHON: python },
  });
  try {
    const page = await app.firstWindow();
    await page.evaluate(
      async ({ endpoint, timeout }) => {
        for (const id of ['local', 'other']) {
          const r = await window.enlumor.saveAiProfile({
            id,
            name: id,
            protocol: 'openai-chat',
            endpoint,
            model: 'fixture-model',
            parameters: {},
            maxOutputTokens: 5000,
            timeoutMs: timeout,
          });
          if (!r.ok) throw Error(r.error.message);
        }
      },
      { endpoint, timeout },
    );
    await app.evaluate(({ dialog }, source) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
    }, source);
    await page.getByRole('button', { name: '打开 PDF', exact: true }).first().click();
    await expect(page.locator('.textLayer span').first()).toBeVisible();
    await page.getByRole('button', { name: '打开 Cruise', exact: true }).click();
    await page.getByRole('button', { name: '开始 Cruise', exact: true }).click();
    await run(page, app, requests, before);
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
}
function fixtureDelta(res: any, text: string) {
  res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] }) + '\n\n');
}
function fixtureDone(res: any, text: string) {
  res.end(
    'data: ' +
      JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] }) +
      '\n\ndata: [DONE]\n\n',
  );
}
async function cruiseSnapshot(page: Page) {
  return page.evaluate(async () => {
    const docs = await window.enlumor.listDocuments();
    if (!docs.ok) throw Error('documents');
    const id = docs.value[0].id;
    const session = await window.enlumor.getCruiseSession(id),
      annotations = await window.enlumor.getAnnotations(id);
    if (!session.ok || !annotations.ok) throw Error('snapshot');
    return { session: session.value, annotations: annotations.value };
  });
}

test('current-block follow-up streams separately, bounds previous completed explanation, and never persists question/answer', async () => {
  await followUpFixture(
    'success',
    (data, res) => {
      if (!data.question) {
        fixtureDone(res, 'Completed explanation ' + '.'.repeat(8300));
        return;
      }
      fixtureDelta(res, 'Follow-up partial');
      setTimeout(() => fixtureDone(res, ' complete'), 300);
    },
    async (page, _app, requests, before) => {
      await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('等待继续');
      await expect(page.getByLabel('Cruise 保存状态', { exact: true })).toHaveText('已保存');
      await page.evaluate(async () => {
        const docs = await window.enlumor.listDocuments();
        if (!docs.ok) throw Error('docs');
        const session = await window.enlumor.getCruiseSession(docs.value[0].id);
        if (!session.ok || !session.value?.block) throw Error('session');
        const saved = await window.enlumor.applyAnnotationChange({
          documentId: docs.value[0].id,
          upserts: [
            {
              ...session.value.block,
              id: 'keep-follow-up-annotation',
              type: 'highlight',
              author: 'user',
              color: '#f4cf58',
              note: 'Keep user annotation',
            },
          ],
          deletes: [],
        });
        if (!saved.ok) throw Error('annotation');
      });
      const original = await cruiseSnapshot(page),
        explanation = await page.getByLabel('Cruise 解释', { exact: true }).textContent();
      await expect(page.getByLabel('当前原文追问', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: '提交追问', exact: true })).toBeDisabled();
      await page.getByLabel('当前原文追问', { exact: true }).fill('  ');
      await expect(page.getByRole('button', { name: '提交追问', exact: true })).toBeDisabled();
      await page.getByLabel('当前原文追问', { exact: true }).fill('Why does the current evidence matter?');
      await page.getByRole('button', { name: '提交追问', exact: true }).click();
      await expect(page.getByLabel('追问回答', { exact: true })).toContainText('Follow-up partial');
      await expect(page.getByRole('button', { name: '解释当前块', exact: true })).toBeDisabled();
      await expect(page.getByRole('button', { name: '提交追问', exact: true })).toBeDisabled();
      await expect(page.getByLabel('追问状态', { exact: true })).toHaveText('追问已完成');
      await expect(page.getByLabel('追问回答', { exact: true })).toHaveText('Follow-up partial complete');
      await expect(page.getByLabel('Cruise 解释', { exact: true })).toHaveText(explanation!);
      expect(requests).toHaveLength(2);
      expect(Object.keys(requests[1]).sort()).toEqual(['blockId', 'previousAnswer', 'question', 'text']);
      expect(requests[1]).toMatchObject({
        blockId: requests[0].blockId,
        text: 'Original evidence page 1',
        question: 'Why does the current evidence matter?',
      });
      expect(requests[1].previousAnswer).toHaveLength(8192);
      expect(requests[1].previousAnswer).toBe(explanation!.slice(0, 8192));
      expect(await cruiseSnapshot(page)).toEqual(original);
      expect(createHash('sha256').update(readFileSync(source)).digest('hex')).toBe(before);
      await expect(page.locator('.cruise-panel')).toContainText('解释摘录不是原文');
      mkdirSync('evidence/v051-wave-a', { recursive: true });
      await page.screenshot({ path: 'evidence/v051-wave-a/TASK1-follow-up-complete.png' });
      await page.getByRole('button', { name: '退出 Cruise', exact: true }).click();
      await page.getByRole('button', { name: '打开 Cruise', exact: true }).click();
      await expect(page.getByLabel('当前原文追问', { exact: true })).toHaveValue('');
      await expect(page.getByLabel('追问回答', { exact: true })).not.toContainText('Follow-up');
      expect(requests).toHaveLength(2);
    },
  );
});
for (const failure of ['cancel', '429', 'truncated', 'timeout'] as const)
  test(`current-block follow-up ${failure} retains question and only manual retry succeeds without changing explanation/cache/source`, async () => {
    let followCalls = 0;
    await followUpFixture(
      failure,
      (data, res) => {
        if (!data.question) {
          fixtureDone(res, 'Original completed explanation');
          return;
        }
        followCalls++;
        if (followCalls > 1) {
          fixtureDone(res, 'Recovered follow-up');
          return;
        }
        if (failure === '429') {
          res.writeHead(429);
          res.end('private fixture diagnostic');
          return;
        }
        fixtureDelta(res, 'Partial follow-up');
        if (failure === 'truncated') res.end();
      },
      async (page, _app, requests, before) => {
        await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('等待继续');
        await expect(page.getByLabel('Cruise 保存状态', { exact: true })).toHaveText('已保存');
        const original = await cruiseSnapshot(page);
        await page.getByLabel('当前原文追问', { exact: true }).fill('Keep this question');
        await page.getByRole('button', { name: '提交追问', exact: true }).click();
        if (failure === 'cancel') {
          await expect(page.getByLabel('追问回答', { exact: true })).toContainText('Partial follow-up');
          await page.getByRole('button', { name: '取消追问', exact: true }).click();
          await expect(page.getByLabel('追问状态', { exact: true })).toHaveText('追问已取消');
        } else
          await expect(page.locator('.cruise-follow-up [role="alert"]')).toContainText(
            failure === '429' ? 'AI_HTTP_429' : failure === 'timeout' ? 'AI_TIMEOUT' : 'AI_INCOMPLETE',
          );
        await expect(page.getByLabel('当前原文追问', { exact: true })).toHaveValue('Keep this question');
        expect(requests).toHaveLength(2);
        await expect(page.getByLabel('Cruise 解释', { exact: true })).toHaveText('Original completed explanation');
        await page.getByRole('button', { name: '重试追问', exact: true }).click();
        await expect(page.getByLabel('追问状态', { exact: true })).toHaveText('追问已完成');
        await expect(page.getByLabel('追问回答', { exact: true })).toHaveText('Recovered follow-up');
        expect(requests).toHaveLength(3);
        expect(requests[2]).toEqual(requests[1]);
        expect(await cruiseSnapshot(page)).toEqual(original);
        expect(createHash('sha256').update(readFileSync(source)).digest('hex')).toBe(before);
      },
      failure === 'timeout' ? 500 : 5000,
    );
  });
test('failed normal partial is not sent as previous model answer in a follow-up', async () => {
  await followUpFixture(
    'failed-normal',
    (data, res) => {
      if (data.question) {
        fixtureDone(res, 'Answer without previous success');
        return;
      }
      fixtureDelta(res, 'Failed normal partial');
      res.end();
    },
    async (page, _app, requests) => {
      await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('解释未完成');
      await page.getByLabel('当前原文追问', { exact: true }).fill('What does the source say?');
      await page.getByRole('button', { name: '提交追问', exact: true }).click();
      await expect(page.getByLabel('追问状态', { exact: true })).toHaveText('追问已完成');
      expect(requests[1]).toEqual({
        blockId: requests[0].blockId,
        text: 'Original evidence page 1',
        question: 'What does the source say?',
      });
      await expect(page.getByLabel('Cruise 解释', { exact: true })).toHaveText('Failed normal partial');
    },
  );
});
for (const context of ['pause', 'block', 'profile', 'settings', 'background', 'unmount', 'document'] as const)
  test(`follow-up ${context} invalidates ownership before late provider completion`, async () => {
    let late: any;
    await followUpFixture(
      'context-' + context,
      (data, res) => {
        if (!data.question) {
          fixtureDone(res, 'Original completed explanation');
          return;
        }
        fixtureDelta(res, 'Old partial');
        late = res;
      },
      async (page, app, requests) => {
        await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('等待继续');
        await page.evaluate(() => {
          window.enlumor.onAiText((e) => {
            if (e.text === 'Old partial') (window as any).__oldFollowId = e.requestId;
          });
        });
        await page.getByLabel('当前原文追问', { exact: true }).fill('Old question');
        await page.getByRole('button', { name: '提交追问', exact: true }).click();
        await expect(page.getByLabel('追问回答', { exact: true })).toHaveText('Old partial');
        const oldId = await page.evaluate(() => (window as any).__oldFollowId as string);
        expect(oldId).toBeTruthy();
        if (context === 'pause') await page.getByRole('button', { name: '暂停 Cruise', exact: true }).click();
        if (context === 'block') await page.getByRole('button', { name: '略过当前块', exact: true }).click();
        if (context === 'profile') await page.getByLabel('Cruise 服务', { exact: true }).selectOption('other');
        if (context === 'settings') {
          await page.locator('.cruise-panel').getByRole('button', { name: '模型设置', exact: true }).click();
          await page.keyboard.press('Escape');
        }
        if (context === 'background') {
          await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
          await expect(page.getByLabel('追问状态', { exact: true })).toHaveText('追问已取消');
          await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
        }
        if (context === 'unmount') {
          await page.getByRole('button', { name: '退出 Cruise', exact: true }).click();
          await page.getByRole('button', { name: '打开 Cruise', exact: true }).click();
        }
        if (context === 'document') {
          const next = path.join(folder, 'another document.pdf');
          execFileSync(python, [
            '-c',
            "import pymupdf as f;d=f.open();p=d.new_page();p.insert_text((60,100),'Another document evidence');d.save(" +
              JSON.stringify(next) +
              ' )',
          ]);
          await app.evaluate(({ dialog }, next) => {
            dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [next] });
          }, next);
          await page.getByRole('button', { name: '打开 PDF', exact: true }).first().click();
          await expect(page.locator('.cruise-panel')).toHaveCount(0);
          await page.getByRole('button', { name: '打开 Cruise', exact: true }).click();
          await page.getByRole('button', { name: '开始 Cruise', exact: true }).click();
          await expect(page.getByLabel('Cruise 原文', { exact: true })).toContainText('Another document evidence');
          await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('等待继续');
        }
        if (late && !late.destroyed) fixtureDone(late, ' WRONG LATE ANSWER');
        await app.evaluate(({ BrowserWindow }, requestId) => {
          const wc = BrowserWindow.getAllWindows()[0].webContents;
          wc.send('cruise:text', { requestId, type: 'delta', text: 'WRONG INJECTED LATE' });
          wc.send('cruise:text', { requestId, type: 'done' });
          wc.send('cruise:text', { requestId, type: 'error', code: 'AI_FAILED' });
        }, oldId);
        await page.waitForTimeout(150);
        await expect(page.getByLabel('追问回答', { exact: true })).not.toContainText('WRONG');
        await expect(page.getByLabel('Cruise 解释', { exact: true })).not.toContainText('WRONG');
        expect(requests).toHaveLength(context === 'document' ? 3 : 2);
        if (['block', 'profile', 'unmount', 'document'].includes(context)) {
          await expect(page.getByLabel('当前原文追问', { exact: true })).toHaveValue('');
          await expect(page.getByLabel('追问回答', { exact: true })).not.toContainText('Old partial');
        } else {
          await expect(page.getByLabel('追问状态', { exact: true })).toHaveText('追问已取消');
          await expect(page.getByLabel('当前原文追问', { exact: true })).toHaveValue('Old question');
        }
      },
    );
  });

async function selectFixtureText(page: Page, keyboard = false) {
  await page.evaluate((keyboard) => {
    const span = document.querySelector('.textLayer span')!;
    const range = document.createRange();
    range.selectNodeContents(span);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    document
      .querySelector('#viewerContainer')!
      .dispatchEvent(
        keyboard
          ? new KeyboardEvent('keyup', { key: 'ArrowRight', shiftKey: true, bubbles: true })
          : new MouseEvent('mouseup', { bubbles: true }),
      );
  }, keyboard);
}
for (const control of [
  'wheel',
  'key-page',
  'page',
  'selection',
  'key-selection',
  'zoom',
  'zoom-out',
  'fit-width',
  'fit-page',
  'annotation',
  'annotation-source',
  'drawing',
  'search',
  'search-next',
  'rotation',
  'layout',
  'blocks',
  'sidebar',
  'divider',
] as const)
  test(`follow-up manual ${control} cancels before late completion and preserves user viewport/cache/source`, async () => {
    let late: any;
    await followUpFixture(
      'manual-' + control,
      (data, res) => {
        if (!data.question) {
          fixtureDone(res, 'Original completed explanation');
          return;
        }
        fixtureDelta(res, 'Old partial');
        late = res;
      },
      async (page, app, requests, before) => {
        await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('等待继续');
        if (control === 'annotation' || control === 'annotation-source') {
          await selectFixtureText(page);
          await page.getByRole('button', { name: '高亮选区', exact: true }).click();
          await expect(page.locator('[data-testid="annotation-item"]')).toHaveCount(1);
        }
        if (control === 'search-next') {
          await page.getByLabel('全文搜索', { exact: true }).fill('Original evidence');
          await page.getByLabel('全文搜索', { exact: true }).press('Enter');
          await expect(page.locator('.textLayer .highlight').first()).toBeVisible();
        }
        await expect(page.getByLabel('Cruise 保存状态', { exact: true })).toHaveText('已保存');
        const original = await cruiseSnapshot(page);
        await page.evaluate(() => {
          window.enlumor.onAiText((e) => {
            if (e.text === 'Old partial') (window as any).__manualFollowId = e.requestId;
          });
        });
        await page.getByLabel('当前原文追问', { exact: true }).fill('Retain the manual question');
        await page.getByRole('button', { name: '提交追问', exact: true }).click();
        await expect(page.getByLabel('追问回答', { exact: true })).toHaveText('Old partial');
        const oldId = await page.evaluate(() => (window as any).__manualFollowId as string);
        expect(oldId).toBeTruthy();
        if (control === 'wheel') await page.locator('#viewerContainer').dispatchEvent('wheel', { deltaY: 100 });
        if (control === 'key-page') await page.locator('#viewerContainer').press('PageDown');
        if (control === 'page') {
          await page.getByLabel('跳转页码', { exact: true }).fill('2');
          await page.getByLabel('跳转页码', { exact: true }).press('Enter');
          await expect(page.getByLabel('跳转页码', { exact: true })).toHaveValue('2');
        }
        if (control === 'selection') {
          await selectFixtureText(page);
          await expect(page.getByRole('button', { name: '高亮选区', exact: true })).toBeEnabled();
        }
        if (control === 'key-selection') {
          await selectFixtureText(page, true);
          await expect(page.getByRole('button', { name: '高亮选区', exact: true })).toBeEnabled();
        }
        if (control === 'zoom') {
          await page.getByRole('button', { name: '放大', exact: true }).click();
          await expect(page.locator('.zoom-label')).toHaveText('110%');
        }
        if (control === 'zoom-out') {
          await page.getByRole('button', { name: '缩小', exact: true }).click();
          await expect(page.locator('.zoom-label')).toHaveText('91%');
        }
        if (control === 'fit-width' || control === 'fit-page')
          await page.getByRole('button', { name: control === 'fit-width' ? '适宽' : '适页', exact: true }).click();
        if (control === 'annotation') {
          await page.getByRole('button', { name: '应用颜色', exact: true }).click();
          await expect(page.locator('[data-testid="annotation-item"]')).toHaveCount(1);
        }
        if (control === 'annotation-source') await page.locator('.annotation-source').click();
        if (control === 'drawing') {
          await page.getByRole('button', { name: '绘制画笔', exact: true }).click();
          await expect(page.getByRole('button', { name: '绘制画笔', exact: true })).toHaveAttribute(
            'aria-pressed',
            'true',
          );
        }
        if (control === 'search') {
          await page.getByLabel('全文搜索', { exact: true }).fill('Second independent');
          await page.getByLabel('全文搜索', { exact: true }).press('Enter');
          await expect(page.locator('.textLayer .highlight').first()).toBeVisible();
        }
        if (control === 'search-next') await page.getByRole('button', { name: '下一个搜索结果', exact: true }).click();
        if (control === 'rotation') await page.getByRole('button', { name: '旋转页面', exact: true }).click();
        if (control === 'layout') {
          await page.getByLabel('阅读模式', { exact: true }).selectOption('single');
          await expect(page.getByLabel('阅读模式', { exact: true })).toHaveValue('single');
        }
        if (control === 'blocks') {
          await page.getByRole('button', { name: '读取本页阅读块', exact: true }).click();
          await page.getByRole('button', { name: '定位阅读块 2', exact: true }).click();
        }
        if (control === 'sidebar') {
          await page.getByRole('button', { name: '收起批注栏', exact: true }).click();
          await expect(page.locator('.annotations')).toBeHidden();
        }
        if (control === 'divider')
          await page.getByRole('separator', { name: '调整批注栏宽度', exact: true }).press('ArrowLeft');
        await expect(page.getByLabel('追问状态', { exact: true })).toHaveText('追问已取消', { timeout: 1500 });
        await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('已暂停');
        await page.waitForTimeout(200);
        const viewport = await page
            .locator('#viewerContainer')
            .evaluate((el) => ({ top: el.scrollTop, left: el.scrollLeft })),
          quote = await page.getByLabel('Cruise 原文', { exact: true }).textContent();
        if (late && !late.destroyed) fixtureDone(late, ' WRONG LATE ANSWER');
        await app.evaluate(({ BrowserWindow }, requestId) => {
          const wc = BrowserWindow.getAllWindows()[0].webContents;
          wc.send('cruise:text', { requestId, type: 'delta', text: 'WRONG INJECTED LATE' });
          wc.send('cruise:text', { requestId, type: 'done' });
          wc.send('cruise:text', { requestId, type: 'error', code: 'AI_FAILED' });
        }, oldId);
        await page.waitForTimeout(150);
        await expect(page.getByLabel('追问回答', { exact: true })).toHaveText('Old partial');
        await expect(page.getByLabel('Cruise 解释', { exact: true })).toHaveText('Original completed explanation');
        await expect(page.getByLabel('Cruise 原文', { exact: true })).toHaveText(quote!);
        await expect(page.getByLabel('当前原文追问', { exact: true })).toHaveValue('Retain the manual question');
        expect(
          await page.locator('#viewerContainer').evaluate((el) => ({ top: el.scrollTop, left: el.scrollLeft })),
        ).toEqual(viewport);
        await expect(page.getByLabel('Cruise 保存状态', { exact: true })).toHaveText('已保存');
        expect(await cruiseSnapshot(page)).toEqual(original);
        expect(requests).toHaveLength(2);
        expect(createHash('sha256').update(readFileSync(source)).digest('hex')).toBe(before);
        mkdirSync('evidence/v051-wave-a', { recursive: true });
        await page.screenshot({ path: 'evidence/v051-wave-a/TASK2-manual-' + control + '.png' });
      },
    );
  });

// Selection predates the request: the popover action itself must cancel, not the selection callback.
for (const action of ['高亮', '下划线', '删除线', '写便签'] as const)
  test(`retained-selection popover ${action} invalidates follow-up before late events`, async () => {
    let late: any;
    await followUpFixture(
      'retained-popover-' + action,
      (data, res) => {
        if (!data.question) {
          fixtureDone(res, 'Original completed explanation');
          return;
        }
        fixtureDelta(res, 'Old partial');
        late = res;
      },
      async (page, app, requests, before) => {
        await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('等待继续');
        await selectFixtureText(page);
        await expect(page.getByRole('toolbar', { name: '选区工具', exact: true })).toBeVisible();
        await expect(page.getByLabel('Cruise 保存状态', { exact: true })).toHaveText('已保存');
        const original = await cruiseSnapshot(page);
        await page.evaluate(() => {
          window.enlumor.onAiText((e) => {
            if (e.text === 'Old partial') (window as any).__popoverFollowId = e.requestId;
          });
        });
        await page.getByLabel('当前原文追问', { exact: true }).fill('Retained selection question');
        await page.getByRole('button', { name: '提交追问', exact: true }).click();
        await expect(page.getByLabel('追问回答', { exact: true })).toHaveText('Old partial');
        await expect(page.getByLabel('追问状态', { exact: true })).toHaveText('正在追问');
        const oldId = await page.evaluate(() => (window as any).__popoverFollowId as string);
        expect(oldId).toBeTruthy();
        await page
          .getByRole('toolbar', { name: '选区工具', exact: true })
          .getByRole('button', { name: action, exact: true })
          .click();
        if (action === '写便签')
          await expect(page.getByRole('dialog', { name: '添加便签', exact: true })).toBeVisible();
        else await expect(page.locator('[data-testid="annotation-item"]')).toHaveCount(1);
        const viewport = await page
          .locator('#viewerContainer')
          .evaluate((el) => ({ top: el.scrollTop, left: el.scrollLeft }));
        if (late && !late.destroyed) fixtureDone(late, ' WRONG LATE ANSWER');
        await app.evaluate(({ BrowserWindow }, requestId) => {
          const wc = BrowserWindow.getAllWindows()[0].webContents;
          wc.send('cruise:text', { requestId, type: 'delta', text: 'WRONG INJECTED LATE' });
          wc.send('cruise:text', { requestId, type: 'done' });
          wc.send('cruise:text', { requestId, type: 'error', code: 'AI_FAILED' });
        }, oldId);
        await page.waitForTimeout(150);
        await expect(page.getByLabel('追问回答', { exact: true })).toHaveText('Old partial');
        await expect(page.getByLabel('追问状态', { exact: true })).toHaveText('追问已取消');
        await expect(page.getByLabel('Cruise 状态', { exact: true })).toHaveText('已暂停');
        await expect(page.getByLabel('Cruise 解释', { exact: true })).toHaveText('Original completed explanation');
        await expect(page.getByLabel('当前原文追问', { exact: true })).toHaveValue('Retained selection question');
        expect(
          await page.locator('#viewerContainer').evaluate((el) => ({ top: el.scrollTop, left: el.scrollLeft })),
        ).toEqual(viewport);
        if (action === '写便签')
          await page
            .getByRole('dialog', { name: '添加便签', exact: true })
            .getByRole('button', { name: '取消', exact: true })
            .click();
        await expect(page.getByLabel('Cruise 保存状态', { exact: true })).toHaveText('已保存');
        const after = await cruiseSnapshot(page);
        expect(after.session).toEqual(original.session);
        expect(after.annotations).toHaveLength(action === '写便签' ? 0 : 1);
        if (action !== '写便签')
          expect(after.annotations[0]).toMatchObject({
            type: action === '高亮' ? 'highlight' : action === '下划线' ? 'underline' : 'strikeout',
            author: 'user',
          });
        expect(requests).toHaveLength(2);
        expect(createHash('sha256').update(readFileSync(source)).digest('hex')).toBe(before);
      },
    );
  });
