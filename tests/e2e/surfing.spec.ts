import { test, expect, _electron as electron } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const root = path.resolve('.'),
  folder = mkdtempSync(path.join(tmpdir(), 'enlumor-surfing-ui-')),
  python = path.join(root, '.venv/Scripts/python.exe'),
  source = path.join(folder, 'Real source.pdf');
execFileSync(python, [
  '-c',
  `import pymupdf as f;d=f.open()
for i in range(2):
 p=d.new_page();p.insert_text((60,100),'Real source page '+str(i+1));p.insert_text((60,150),'Evidence for exploration '+str(i+1))
d.save(${JSON.stringify(source)})`,
]);
test('Surfing explicitly sends full text, offers evidence entry points and explains user-selected source', async () => {
  const before = createHash('sha256').update(readFileSync(source)).digest('hex'),
    requests: any[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = JSON.parse(raw),
      data = JSON.parse(body.messages[1].content);
    requests.push(data);
    const id = data.passages.find((p: any) => p.pageNumber === 2).id;
    const result = data.selectedStop
      ? { text: 'Local simulated explanation with original evidence.', passageIds: [id] }
      : {
          stops: [
            { title: 'Explore the research question', reason: 'Start from the actual second page', passageIds: [id] },
            { title: 'Explore supporting evidence', reason: 'Compare the source', passageIds: [data.passages[0].id] },
          ],
        };
    res.setHeader('content-type', 'text/event-stream');
    res.end(
      'data: ' +
        JSON.stringify({ choices: [{ delta: { content: JSON.stringify(result) }, finish_reason: 'stop' }] }) +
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
        id: 'surf-local',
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
    await page.getByRole('button', { name: '打开 Surfing', exact: true }).click();
    expect(requests).toHaveLength(0);
    await page.getByRole('button', { name: '准备本地全文', exact: true }).click();
    await expect(page.getByLabel('Surfing 状态', { exact: true })).toHaveText('已准备文字');
    expect(requests).toHaveLength(0);
    await page.getByLabel('Surfing 模型上下文窗口（tokens）', { exact: true }).fill('128000');
    await expect(page.getByRole('button', { name: '生成探索切入点', exact: true })).toBeDisabled();
    await page.getByLabel('确认将当前论文提取文字发送给所选服务', { exact: true }).check();
    await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Explore the research question', exact: true })).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0].passages.some((p: any) => p.pageNumber === 1)).toBe(true);
    expect(requests[0].passages.some((p: any) => p.pageNumber === 2)).toBe(true);
    await expect(page.getByLabel('跳转页码', { exact: true })).toHaveValue('1');
    await page.getByRole('button', { name: 'Explore the research question', exact: true }).click();
    await expect(page.getByLabel('Surfing 解释', { exact: true })).toContainText('Local simulated explanation');
    await expect(page.getByLabel('跳转页码', { exact: true })).toHaveValue('2');
    expect(requests).toHaveLength(2);
    await page.getByRole('button', { name: '暂停 Surfing', exact: true }).click();
    await expect(page.getByLabel('Surfing 状态', { exact: true })).toHaveText('已暂停');
    await page.waitForTimeout(300);
    expect(requests).toHaveLength(2);
    await page.getByRole('button', { name: '跳过到下一处', exact: true }).click();
    await expect(page.getByLabel('跳转页码', { exact: true })).toHaveValue('1');
    expect(requests).toHaveLength(2);
    await page.getByRole('button', { name: '回看上一处', exact: true }).click();
    await expect(page.getByLabel('跳转页码', { exact: true })).toHaveValue('2');
    await expect(page.getByLabel('Surfing 解释', { exact: true })).toContainText('Local simulated explanation');
    expect(requests).toHaveLength(2);
    expect(createHash('sha256').update(readFileSync(source)).digest('hex')).toBe(before);
    mkdirSync('evidence/surfing-2026-10-24/T3C-ui', { recursive: true });
    await page.screenshot({ path: 'evidence/surfing-2026-10-24/T3C-ui/surfing.png' });
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

async function launchAndPrepareSurfing(endpoint: string, suffix: string, model = 'gpt-4o-mini') {
  const app = await electron.launch({
    executablePath: process.env.ENLUMOR_TEST_APP,
    args: [...(process.env.ENLUMOR_TEST_APP ? [] : [root]), '--user-data-dir=' + path.join(folder, suffix)],
    env: { ...process.env, ENLUMOR_PYTHON: python },
  });
  const page = await app.firstWindow();
  await page.evaluate(
    async ({ endpoint, model }) => {
      await window.enlumor.saveAiProfile({
        id: 'local',
        name: 'Local test',
        protocol: 'openai-chat',
        endpoint,
        model,
        maxOutputTokens: 1000,
        timeoutMs: 10000,
        parameters: {},
      });
    },
    { endpoint, model },
  );
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, source);
  await page.getByRole('button', { name: '打开 PDF', exact: true }).first().click();
  await expect(page.locator('.textLayer span').first()).toBeVisible();
  await page.getByRole('button', { name: '打开 Surfing', exact: true }).click();
  await page.getByRole('button', { name: '准备本地全文', exact: true }).click();
  await expect(page.getByLabel('Surfing 状态', { exact: true })).toHaveText('已准备文字');
  await page.getByLabel('Surfing 模型上下文窗口（tokens）', { exact: true }).fill('128000');
  await page.getByLabel('确认将当前论文提取文字发送给所选服务', { exact: true }).check();
  return { app, page };
}
function sendMock(res: import('node:http').ServerResponse, value: unknown) {
  if (res.destroyed) return;
  res.setHeader('content-type', 'text/event-stream');
  res.end(
    'data: ' +
      JSON.stringify({ choices: [{ delta: { content: JSON.stringify(value) }, finish_reason: 'stop' }] }) +
      '\n\ndata: [DONE]\n\n',
  );
}
for (const takeover of ['wheel', 'PageDown'] as const)
  test(`Surfing ${takeover} during an in-flight explanation keeps the request and shows the reply`, async () => {
    let calls = 0,
      release = () => {};
    const server = createServer(async (req, res) => {
      let raw = '';
      for await (const c of req) raw += c;
      const data = JSON.parse(JSON.parse(raw).messages[1].content);
      calls++;
      if (data.selectedStop) {
        release = () => sendMock(res, { text: 'Late kept explanation', passageIds: [data.passages[0].id] });
        return;
      }
      sendMock(res, {
        stops: [{ title: 'Pending entry', reason: 'Explore the paper', passageIds: [data.passages[0].id] }],
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { app, page } = await launchAndPrepareSurfing(
      'http://127.0.0.1:' + (server.address() as any).port + '/v1',
      'takeover-' + takeover,
    );
    try {
      await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
      await page.getByRole('button', { name: 'Pending entry', exact: true }).click();
      await expect.poll(() => calls).toBe(2);
      await expect(page.getByLabel('Surfing 状态', { exact: true })).toHaveText('解释中');
      const viewer = page.locator('#viewerContainer');
      await viewer.focus();
      if (takeover === 'PageDown') await page.keyboard.press('PageDown');
      else {
        const box = await viewer.boundingBox();
        await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
        await page.mouse.wheel(0, 150);
      }
      await page.waitForTimeout(300);
      await expect(page.getByLabel('Surfing 状态', { exact: true })).toHaveText('解释中');
      release();
      await expect(page.getByLabel('Surfing 解释', { exact: true })).toContainText('Late kept explanation');
      await expect(page.getByLabel('Surfing 状态', { exact: true })).toHaveText('等待你的选择');
      await expect(page.getByLabel('Surfing 回答提示', { exact: true })).toHaveText('这一处的讲解已到。');
      expect(calls).toBe(2);
    } finally {
      await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
for (const mode of ['cancel', 'failure'] as const)
  test(`Surfing route regeneration ${mode} invalidates old clickable route and permits retry`, async () => {
    let calls = 0,
      release = () => {};
    const server = createServer(async (req, res) => {
      let raw = '';
      for await (const c of req) raw += c;
      const data = JSON.parse(JSON.parse(raw).messages[1].content);
      calls++;
      const route = { stops: [{ title: 'Old entry', reason: 'An actual source', passageIds: [data.passages[0].id] }] };
      if (calls === 2) {
        if (mode === 'failure') {
          res.writeHead(429);
          res.end('private failure');
        } else release = () => sendMock(res, route);
        return;
      }
      sendMock(res, route);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { app, page } = await launchAndPrepareSurfing(
      'http://127.0.0.1:' + (server.address() as any).port + '/v1',
      'regen-' + mode,
    );
    try {
      await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Old entry', exact: true })).toBeVisible();
      await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
      await expect.poll(() => calls).toBe(2);
      await expect(page.getByRole('button', { name: 'Old entry', exact: true })).toHaveCount(0);
      if (mode === 'cancel') {
        await page.getByRole('button', { name: '暂停 Surfing', exact: true }).click();
        release();
      } else {
        // A new reader gets the cause and the next step in Chinese, with the code kept for diagnosis.
        await expect(page.getByRole('alert')).toContainText('被服务商限流');
        await expect(page.getByRole('alert')).toContainText('AI_HTTP_429');
      }
      await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Old entry', exact: true })).toBeVisible();
      expect(calls).toBe(3);
    } finally {
      await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

test('Surfing restores committed progress after restart without API or automatic navigation', async () => {
  let calls = 0;
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const data = JSON.parse(JSON.parse(raw).messages[1].content);
    calls++;
    const id = data.passages.find((p: any) => p.pageNumber === 2).id;
    sendMock(
      res,
      data.selectedStop
        ? { text: 'Persisted local explanation', passageIds: [id] }
        : { stops: [{ title: 'Saved entry', reason: 'Keep the exploration', passageIds: [id] }] },
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = 'http://127.0.0.1:' + (server.address() as any).port + '/v1';
  let { app, page } = await launchAndPrepareSurfing(endpoint, 'persistence');
  try {
    await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
    await page.getByRole('button', { name: 'Saved entry', exact: true }).click();
    await expect(page.getByLabel('Surfing 解释', { exact: true })).toContainText('Persisted local explanation');
    await expect(page.getByLabel('Surfing 保存状态', { exact: true })).toHaveText('已保存');
    expect(calls).toBe(2);
    await page.waitForTimeout(350);
    await app.evaluate(({ app }) => app.exit(0));
    app = await electron.launch({
      executablePath: process.env.ENLUMOR_TEST_APP,
      args: [...(process.env.ENLUMOR_TEST_APP ? [] : [root]), '--user-data-dir=' + path.join(folder, 'persistence')],
      env: { ...process.env, ENLUMOR_PYTHON: python },
    });
    page = await app.firstWindow();
    await expect(page.locator('.textLayer span').first()).toBeVisible();
    await page.getByLabel('跳转页码', { exact: true }).fill('1');
    await page.getByLabel('跳转页码', { exact: true }).press('Enter');
    await page.getByRole('button', { name: '打开 Surfing', exact: true }).click();
    /* opening prepares the local text and restores saved progress by itself */ await expect(
      page.getByLabel('Surfing 状态', { exact: true }),
    ).toHaveText('已暂停');
    await expect(page.getByLabel('Surfing 解释', { exact: true })).toContainText('Persisted local explanation');
    await expect(page.getByLabel('Surfing 保存状态', { exact: true })).toHaveText('已保存');
    await expect(page.getByLabel('跳转页码', { exact: true })).toHaveValue('1');
    await expect(page.getByLabel('确认将当前论文提取文字发送给所选服务', { exact: true })).not.toBeChecked();
    await page.waitForTimeout(300);
    expect(calls).toBe(2);
    await page.getByRole('button', { name: 'Saved entry', exact: true }).click();
    await expect(page.getByLabel('跳转页码', { exact: true })).toHaveValue('2');
    expect(calls).toBe(2);
    await page.locator('.surfing-setup summary').click();
    await page.getByLabel('确认将当前论文提取文字发送给所选服务', { exact: true }).check();
    await page.getByRole('button', { name: '解释这个切入点', exact: true }).click();
    await expect.poll(() => calls).toBe(3);
    await expect(page.getByLabel('Surfing 保存状态', { exact: true })).toHaveText('已保存');
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
test('Surfing failed save keeps progress, blocks close and permits explicit retry', async () => {
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const data = JSON.parse(JSON.parse(raw).messages[1].content);
    sendMock(
      res,
      data.selectedStop
        ? { text: 'Unsaved explanation remains visible', passageIds: [data.passages[0].id] }
        : { stops: [{ title: 'Retry entry', reason: 'An actual source', passageIds: [data.passages[0].id] }] },
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { app, page } = await launchAndPrepareSurfing(
    'http://127.0.0.1:' + (server.address() as any).port + '/v1',
    'save-failure',
  );
  let db: import('node:sqlite').DatabaseSync | undefined;
  try {
    await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
    await expect(page.getByLabel('Surfing 保存状态', { exact: true })).toHaveText('已保存');
    const { DatabaseSync } = await import('node:sqlite');
    db = new DatabaseSync(path.join(folder, 'save-failure', 'workspace.sqlite'));
    db.exec(
      "CREATE TRIGGER fail_surfing_save BEFORE UPDATE ON surfing_sessions BEGIN SELECT RAISE(ABORT,'SURFING_TEST_SAVE_FAILED'); END",
    );
    await page.getByRole('button', { name: 'Retry entry', exact: true }).click();
    await expect(page.getByLabel('Surfing 解释', { exact: true })).toContainText('Unsaved explanation remains visible');
    await expect(page.getByLabel('Surfing 保存状态', { exact: true })).toHaveText('保存失败');
    await page.getByRole('button', { name: '关闭 Surfing', exact: true }).click();
    await expect(page.getByLabel('Surfing 共读', { exact: true })).toHaveCount(1);
    await expect(page.getByLabel('Surfing 解释', { exact: true })).toContainText('Unsaved explanation remains visible');
    const retry = page.getByRole('button', { name: '重试保存 Surfing 进度', exact: true }),
      saveStatus = page.getByLabel('Surfing 保存状态', { exact: true });
    await expect(retry).toBeVisible();
    db.exec('DROP TRIGGER fail_surfing_save');
    // The reading autosave (500 ms after the page last moved) also retries a failed Surfing save, so when the scroll to the
    // explained passage settles late the progress is already saved and the button has gone; otherwise the explicit retry saves it.
    await expect(async () => {
      if ((await saveStatus.textContent()) !== '已保存') await retry.click({ timeout: 1000 });
      await expect(saveStatus).toHaveText('已保存', { timeout: 1000 });
    }).toPass();
    await page.getByRole('button', { name: '关闭 Surfing', exact: true }).click();
    await expect(page.getByLabel('Surfing 共读', { exact: true })).toHaveCount(0);
  } finally {
    db?.close();
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('Surfing native close flush pauses pending explanation but ordinary reading autosave does not', async () => {
  let calls = 0,
    release = () => {};
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const data = JSON.parse(JSON.parse(raw).messages[1].content);
    calls++;
    if (data.selectedStop) {
      release = () => sendMock(res, { text: 'Unwanted after close flush', passageIds: [data.passages[0].id] });
      return;
    }
    sendMock(res, {
      stops: [{ title: 'Close pending entry', reason: 'Original evidence', passageIds: [data.passages[0].id] }],
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { app, page } = await launchAndPrepareSurfing(
    'http://127.0.0.1:' + (server.address() as any).port + '/v1',
    'close-pending',
  );
  try {
    await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
    await page.getByRole('button', { name: 'Close pending entry', exact: true }).click();
    await expect.poll(() => calls).toBe(2);
    await page.waitForTimeout(700);
    await expect(page.getByLabel('Surfing 状态', { exact: true })).toHaveText('解释中');
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].webContents.send('reading:flush');
    });
    await expect(page.getByLabel('Surfing 状态', { exact: true })).toHaveText('已暂停');
    release();
    await page.waitForTimeout(300);
    await expect(page.getByLabel('Surfing 解释', { exact: true })).not.toContainText('Unwanted after close flush');
    expect(calls).toBe(2);
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

for (const transition of ['switch', 'close-last'] as const)
  test(`Surfing ${transition} pauses before delayed reading flush and ignores late explanation`, async () => {
    let calls = 0,
      release = () => {};
    const server = createServer(async (req, res) => {
      let raw = '';
      for await (const c of req) raw += c;
      const data = JSON.parse(JSON.parse(raw).messages[1].content);
      calls++;
      if (data.selectedStop) {
        release = () =>
          sendMock(res, { text: 'Late explanation past transition gate', passageIds: [data.passages[0].id] });
        return;
      }
      sendMock(res, {
        stops: [{ title: 'Transition entry', reason: 'Actual evidence', passageIds: [data.passages[0].id] }],
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { app, page } = await launchAndPrepareSurfing(
      'http://127.0.0.1:' + (server.address() as any).port + '/v1',
      'transition-' + transition,
    );
    try {
      if (transition === 'switch') {
        const second = path.join(folder, 'Second source.pdf');
        execFileSync(python, [
          '-c',
          `import pymupdf as f;d=f.open();p=d.new_page();p.insert_text((60,100),'Second independent source');d.save(${JSON.stringify(second)})`,
        ]);
        await app.evaluate(({ dialog }, file) => {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
        }, second);
        await page.getByRole('button', { name: '打开 PDF', exact: true }).first().click();
        await expect(page.getByRole('tab', { name: 'Second source.pdf', exact: true })).toHaveAttribute(
          'aria-selected',
          'true',
        );
        await page.getByRole('tab', { name: 'Real source.pdf', exact: true }).click();
        await page.getByRole('button', { name: '打开 Surfing', exact: true }).click();
        await page.getByRole('button', { name: '准备本地全文', exact: true }).click();
        await expect(page.getByLabel('Surfing 状态', { exact: true })).toHaveText('已准备文字');
        await page.getByLabel('Surfing 模型上下文窗口（tokens）', { exact: true }).fill('128000');
        await page.getByLabel('确认将当前论文提取文字发送给所选服务', { exact: true }).check();
      }
      await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
      await page.getByRole('button', { name: 'Transition entry', exact: true }).click();
      await expect.poll(() => calls).toBe(2);
      await expect(page.getByLabel('Surfing 保存状态', { exact: true })).toHaveText('已保存');
      await page.waitForTimeout(700);
      await expect(page.getByLabel('Surfing 状态', { exact: true })).toHaveText('解释中');
      await app.evaluate(({ ipcMain }: any) => {
        const original = ipcMain._invokeHandlers.get('reading:save');
        const held: Function[] = [];
        (globalThis as any).surfingTransitionHeld = held;
        ipcMain.removeHandler('reading:save');
        ipcMain.handle('reading:save', async (e: any, input: any) => {
          await new Promise<void>((r) => held.push(r));
          return original(e, input);
        });
      });
      if (transition === 'switch') await page.getByRole('tab', { name: 'Second source.pdf', exact: true }).click();
      else await page.keyboard.press('Control+w');
      await expect.poll(() => app.evaluate(() => (globalThis as any).surfingTransitionHeld.length)).toBeGreaterThan(0);
      await expect(page.getByLabel('Surfing 状态', { exact: true })).toHaveText('已暂停');
      release();
      await page.waitForTimeout(250);
      await expect(page.getByLabel('Surfing 解释', { exact: true })).not.toContainText(
        'Late explanation past transition gate',
      );
      await app.evaluate(() => {
        for (const resolve of (globalThis as any).surfingTransitionHeld.splice(0)) resolve();
      });
      await expect(page.getByLabel('Surfing 共读', { exact: true })).toHaveCount(0);
      if (transition === 'switch')
        await expect(page.getByRole('tab', { name: 'Second source.pdf', exact: true })).toHaveAttribute(
          'aria-selected',
          'true',
        );
      else await expect(page.getByRole('tab', { name: 'Real source.pdf', exact: true })).toHaveCount(0);
      expect(calls).toBe(2);
    } finally {
      await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

test('Surfing background blur keeps a held explanation and foreground return does not resend', async () => {
  let calls = 0,
    release = () => {};
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const data = JSON.parse(JSON.parse(raw).messages[1].content);
    calls++;
    if (data.selectedStop) {
      release = () => sendMock(res, { text: 'Kept background answer', passageIds: [data.passages[0].id] });
      return;
    }
    sendMock(res, {
      stops: [{ title: 'Background entry', reason: 'Actual source', passageIds: [data.passages[0].id] }],
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { app, page } = await launchAndPrepareSurfing(
    'http://127.0.0.1:' + (server.address() as any).port + '/v1',
    'negative-background',
  );
  try {
    await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
    await page.getByRole('button', { name: 'Background entry', exact: true }).click();
    await expect.poll(() => calls).toBe(2);
    await expect(page.getByLabel('Surfing 保存状态', { exact: true })).toHaveText('已保存');
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].emit('blur');
    });
    await page.waitForTimeout(300);
    await expect(page.getByLabel('Surfing 状态', { exact: true })).toHaveText('解释中');
    release();
    await expect(page.getByLabel('Surfing 解释', { exact: true })).toContainText('Kept background answer');
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].emit('focus');
    });
    await page.waitForTimeout(400);
    await expect(page.getByLabel('Surfing 状态', { exact: true })).toHaveText('等待你的选择');
    expect(calls).toBe(2);
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('Surfing changed model rejects old explanation and cached restoration without another request', async () => {
  let calls = 0;
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const data = JSON.parse(JSON.parse(raw).messages[1].content);
    calls++;
    sendMock(
      res,
      data.selectedStop
        ? { text: 'Original model explanation', passageIds: [data.passages[0].id] }
        : { stops: [{ title: 'Model-bound entry', reason: 'Actual source', passageIds: [data.passages[0].id] }] },
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = 'http://127.0.0.1:' + (server.address() as any).port + '/v1';
  const { app, page } = await launchAndPrepareSurfing(endpoint, 'negative-model');
  const { DatabaseSync } = await import('node:sqlite');
  let db: InstanceType<typeof DatabaseSync> | undefined;
  try {
    await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
    await page.getByRole('button', { name: 'Model-bound entry', exact: true }).click();
    await expect(page.getByLabel('Surfing 解释', { exact: true })).toContainText('Original model explanation');
    await expect(page.getByLabel('Surfing 保存状态', { exact: true })).toHaveText('已保存');
    db = new DatabaseSync(path.join(folder, 'negative-model/workspace.sqlite'));
    const before = db.prepare('SELECT payload FROM surfing_sessions').get()!.payload;
    await page.evaluate(async (endpoint) => {
      const reply = await window.enlumor.saveAiProfile({
        id: 'local',
        name: 'Local test',
        protocol: 'openai-chat',
        endpoint,
        model: 'gpt-4.1-mini',
        maxOutputTokens: 1000,
        timeoutMs: 10000,
        parameters: {},
      });
      if (!reply.ok) throw Error(reply.error.message);
    }, endpoint);
    await page.getByRole('button', { name: '解释这个切入点', exact: true }).click();
    await expect(page.locator('.surfing-error')).toContainText('SURFING_PROFILE_CHANGED');
    await expect(page.getByLabel('Surfing 解释', { exact: true })).toContainText('Original model explanation');
    expect(calls).toBe(2);
    await page.locator('.surfing-setup summary').click();
    await page.getByRole('button', { name: '准备本地全文', exact: true }).click();
    await expect(page.getByLabel('Surfing 保存状态', { exact: true })).toHaveText('未恢复');
    await expect(page.getByLabel('Surfing 共读', { exact: true })).toContainText('SURFING_PROFILE_CHANGED');
    await expect(page.getByRole('button', { name: 'Model-bound entry', exact: true })).toHaveCount(0);
    await expect(page.getByLabel('确认将当前论文提取文字发送给所选服务', { exact: true })).not.toBeChecked();
    expect(db.prepare('SELECT payload FROM surfing_sessions').get()!.payload).toBe(before);
    expect(calls).toBe(2);
  } finally {
    db?.close();
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('Surfing source replacement after preparation reports source change and sends no request', async () => {
  let calls = 0;
  const server = createServer(async (_req, res) => {
    calls++;
    sendMock(res, { stops: [] });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { app, page } = await launchAndPrepareSurfing(
    'http://127.0.0.1:' + (server.address() as any).port + '/v1',
    'negative-source',
  );
  const fs = await import('node:fs'),
    original = fs.readFileSync(source),
    before = createHash('sha256').update(original).digest('hex');
  try {
    fs.appendFileSync(source, '\n% fixture source changed after snapshot\n');
    expect(createHash('sha256').update(fs.readFileSync(source)).digest('hex')).not.toBe(before);
    await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
    await expect(page.locator('.surfing-error')).toContainText('SOURCE_CHANGED');
    await expect(page.getByLabel('Surfing 状态', { exact: true })).toHaveText('需要处理');
    await page.waitForTimeout(200);
    expect(calls).toBe(0);
    await expect(page.locator('.surfing-stops')).toHaveCount(0);
    await expect(page.getByLabel('跳转页码', { exact: true })).toHaveValue('1');
  } finally {
    fs.writeFileSync(source, original);
    expect(createHash('sha256').update(fs.readFileSync(source)).digest('hex')).toBe(before);
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('Surfing SQL save failure blocks Ctrl+W until explicit retry and retains committed record', async () => {
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const data = JSON.parse(JSON.parse(raw).messages[1].content);
    sendMock(
      res,
      data.selectedStop
        ? { text: 'Unsaved tab explanation', passageIds: [data.passages[0].id] }
        : { stops: [{ title: 'Protected tab entry', reason: 'Actual source', passageIds: [data.passages[0].id] }] },
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { app, page } = await launchAndPrepareSurfing(
    'http://127.0.0.1:' + (server.address() as any).port + '/v1',
    'negative-close-failure',
  );
  const { DatabaseSync } = await import('node:sqlite');
  let db: InstanceType<typeof DatabaseSync> | undefined;
  try {
    await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
    await expect(page.getByLabel('Surfing 保存状态', { exact: true })).toHaveText('已保存');
    db = new DatabaseSync(path.join(folder, 'negative-close-failure/workspace.sqlite'));
    const before = db.prepare('SELECT payload FROM surfing_sessions').get()!.payload;
    db.exec(
      "CREATE TRIGGER fail_surfing_tab_save BEFORE UPDATE ON surfing_sessions BEGIN SELECT RAISE(ABORT,'SURFING_TEST_TAB_SAVE_FAILED'); END",
    );
    await page.getByRole('button', { name: 'Protected tab entry', exact: true }).click();
    await expect(page.getByLabel('Surfing 解释', { exact: true })).toContainText('Unsaved tab explanation');
    await expect(page.getByLabel('Surfing 保存状态', { exact: true })).toHaveText('保存失败');
    await page.keyboard.press('Control+w');
    await expect(page.locator('.statusbar [role="status"]')).toContainText('尚未保存');
    await expect(page.getByRole('tab', { name: 'Real source.pdf', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByLabel('Surfing 解释', { exact: true })).toContainText('Unsaved tab explanation');
    expect(db.prepare('SELECT payload FROM surfing_sessions').get()!.payload).toBe(before);
    db.exec('DROP TRIGGER fail_surfing_tab_save');
    await page.getByRole('button', { name: '重试保存 Surfing 进度', exact: true }).click();
    await expect(page.getByLabel('Surfing 保存状态', { exact: true })).toHaveText('已保存');
    const committed = JSON.parse(String(db.prepare('SELECT payload FROM surfing_sessions').get()!.payload));
    expect(committed.answers['0'].text).toBe('Unsaved tab explanation');
    await page.keyboard.press('Control+w');
    await expect(page.getByRole('tab', { name: 'Real source.pdf', exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Surfing 共读', { exact: true })).toHaveCount(0);
  } finally {
    db?.close();
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('Surfing whole-paper conversation answers abstract from title, remembers follow-up, keeps PDF visible and cancels late answer', async () => {
  const seen: any[] = [];
  let release = () => {};
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const data = JSON.parse(JSON.parse(raw).messages[1].content);
    seen.push(data);
    const answer = {
      text: seen.length === 1 ? '摘要：从全文第二页给出解释。' : '它与RNN不同：关联上一轮摘要。',
      passageIds: [data.passages.find((p: any) => p.pageNumber === 2).id],
    };
    if (seen.length === 3) {
      release = () => sendMock(res, { ...answer, text: '迟到的解释' });
      return;
    }
    sendMock(res, answer);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { app, page } = await launchAndPrepareSurfing(
    'http://127.0.0.1:' + (server.address() as any).port + '/v1',
    'whole-conversation',
    'deepseek-chat',
  );
  try {
    await page.getByLabel('Surfing 随时提问', { exact: true }).fill('给我讲讲这个abstract');
    await page.getByRole('button', { name: '发送问题', exact: true }).click();
    await expect(page.getByLabel('Surfing 对话', { exact: true })).toContainText('从全文第二页给出解释', {
      timeout: 10000,
    });
    expect(seen[0].passages.some((p: any) => p.pageNumber === 2)).toBe(true);
    expect(seen[0].question).toBe('给我讲讲这个abstract');
    await expect(page.getByLabel('跳转页码', { exact: true })).toHaveValue('1');
    const panel = await page.getByLabel('Surfing 共读', { exact: true }).boundingBox(),
      viewer = await page.locator('#viewerContainer').boundingBox();
    expect(viewer!.width).toBeGreaterThan(300);
    expect(
      await page
        .locator('#viewer .page')
        .first()
        .evaluate((el) => el.getBoundingClientRect().width),
    ).toBeLessThanOrEqual(viewer!.width);
    expect(panel!.x).toBeGreaterThanOrEqual(viewer!.x + viewer!.width - 1);
    await page.getByRole('button', { name: '对话原文 · 第 2 页', exact: true }).click();
    await expect(page.getByLabel('跳转页码', { exact: true })).toHaveValue('2');
    await page.getByLabel('Surfing 随时提问', { exact: true }).fill('它与RNN有什么不同');
    await page.getByRole('button', { name: '发送问题', exact: true }).click();
    await expect(page.getByLabel('Surfing 对话', { exact: true })).toContainText('关联上一轮摘要');
    expect(seen[1].conversation[0].question).toBe('给我讲讲这个abstract');
    expect(seen[1].pageNumber).toBe(2);
    await page.getByLabel('Surfing 随时提问', { exact: true }).fill('继续讲');
    await page.getByRole('button', { name: '发送问题', exact: true }).click();
    await expect.poll(() => seen.length).toBe(3);
    await page.getByRole('button', { name: '暂停 Surfing', exact: true }).click();
    release();
    await page.waitForTimeout(200);
    await expect(page.getByLabel('Surfing 对话', { exact: true })).not.toContainText('迟到的解释');
    mkdirSync('evidence/surfing-repair-2026-10-24', { recursive: true });
    await page.screenshot({ path: 'evidence/surfing-repair-2026-10-24/conversation.png' });
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('Surfing works with any configured model and lowers the window when the service reports an overflow', async () => {
  let calls = 0;
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    calls++;
    if (calls === 1) {
      res.statusCode = 400;
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          error: { message: "This model's maximum context length is 65536 tokens.", code: 'context_length_exceeded' },
        }),
      );
      return;
    }
    const data = JSON.parse(JSON.parse(raw).messages[1].content);
    sendMock(res, { stops: [{ title: 'Relay entry', reason: 'Any model works', passageIds: [data.passages[0].id] }] });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { app, page } = await launchAndPrepareSurfing(
    'http://127.0.0.1:' + (server.address() as any).port + '/v1',
    'any-model',
    'anthropic/claude-sonnet-4',
  );
  try {
    await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('已将窗口调整为 65536 tokens');
    await expect(page.getByLabel('Surfing 模型上下文窗口（tokens）', { exact: true })).toHaveValue('65536');
    await expect
      .poll(
        async () => ((await page.evaluate(() => window.enlumor.listAiProfiles())) as any).value[0].contextWindowTokens,
      )
      .toBe(65536);
    await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Relay entry', exact: true })).toBeVisible();
    expect(calls).toBe(2);
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('a vision model can look at a rendered page before answering', async () => {
  const bodies: any[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = JSON.parse(raw);
    bodies.push(body);
    const data = JSON.parse(body.messages[1].content);
    sendMock(
      res,
      body.messages.length === 2
        ? { actions: [{ type: 'view_page', pageNumber: 2 }] }
        : { text: 'Seen page two', passageIds: [data.passages.find((p: any) => p.pageNumber === 2).id] },
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { app, page } = await launchAndPrepareSurfing(
    'http://127.0.0.1:' + (server.address() as any).port + '/v1',
    'vision',
    'gpt-4o',
  );
  try {
    await page.getByLabel('Surfing 随时提问', { exact: true }).fill('What is on page two?');
    await page.getByRole('button', { name: '发送问题', exact: true }).click();
    await expect(page.locator('.surfing-response').first()).toContainText('Seen page two');
    expect(bodies).toHaveLength(2);
    const image = bodies[1].messages[3].content.find((p: any) => p.type === 'image_url').image_url.url;
    expect(image.startsWith('data:image/jpeg;base64,/9j/')).toBe(true);
    expect(bodies[0].messages[0].content).toContain('view_page');
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('guided reading explains, dwells, prefetches the next stop, advances, and stops on takeover', async () => {
  const asked: number[] = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = JSON.parse(raw),
      data = JSON.parse(body.messages[1].content),
      ids = data.passages.map((p: any) => p.id);
    if (data.selectedStop) {
      const i = ['Stop one', 'Stop two', 'Stop three'].indexOf(data.selectedStop.title);
      asked.push(i);
      sendMock(res, { text: 'Explained ' + (i + 1), passageIds: [ids[i % ids.length]] });
      return;
    }
    sendMock(res, {
      stops: ['Stop one', 'Stop two', 'Stop three'].map((title, i) => ({
        title,
        reason: 'r',
        passageIds: [ids[i % ids.length]],
      })),
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { app, page } = await launchAndPrepareSurfing(
    'http://127.0.0.1:' + (server.address() as any).port + '/v1',
    'guided',
  );
  try {
    await page.getByRole('button', { name: '生成探索切入点', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Stop one', exact: true })).toBeVisible();
    await page.getByLabel('每处停留秒数', { exact: true }).fill('5');
    await page.getByLabel('解释深度', { exact: true }).selectOption('concise');
    await page.getByRole('button', { name: '开始带读', exact: true }).click();
    await expect(page.locator('.surfing-stops li.is-current')).toContainText('Explained 1');
    await expect.poll(() => asked).toEqual([0, 1]);
    await expect(page.getByRole('timer')).toContainText('秒后到下一处');
    await expect(page.locator('.surfing-stops li.is-current')).toContainText('Explained 2', { timeout: 9000 });
    const viewer = page.locator('#viewerContainer');
    const box = (await viewer.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 120);
    await expect(page.getByRole('button', { name: '继续带读', exact: true })).toBeVisible();
    await page.waitForTimeout(6500);
    await expect(page.locator('.surfing-stops li.is-current')).toContainText('Stop two');
    expect(asked.length).toBeLessThanOrEqual(3);
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
