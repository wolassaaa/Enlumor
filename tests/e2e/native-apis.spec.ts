import { test, expect, _electron as electron } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { wsFixture } from '../helpers/ws-fixture';
const root = path.resolve('.'),
  folder = mkdtempSync(path.join(tmpdir(), 'enlumor-native-')),
  python = path.join(root, '.venv/Scripts/python.exe');
for (const protocol of ['dashscope', 'spark'] as const)
  test(`${protocol} native configuration saves and passes the connection test`, async () => {
    let received: any;
    const ws =
      protocol === 'spark'
        ? await wsFixture((input, send) => {
            received = input;
            send({
              header: { code: 0, status: 2 },
              payload: {
                choices: {
                  status: 2,
                  seq: 0,
                  text: [{ role: 'assistant', content: 'Native fixture explanation', index: 0 }],
                },
              },
            });
          })
        : null;
    const http = createServer(async (req, res) => {
      let raw = '';
      for await (const c of req) raw += c;
      received = JSON.parse(raw);
      if (req.headers['x-dashscope-sse'] === 'enable') {
        res.setHeader('Content-Type', 'text/event-stream');
        res.end(
          'id:1\nevent:result\ndata: ' +
            JSON.stringify({
              output: {
                choices: [{ message: { role: 'assistant', content: 'Native fixture ' }, finish_reason: 'null' }],
              },
            }) +
            '\n\ndata: ' +
            JSON.stringify({
              output: { choices: [{ message: { role: 'assistant', content: 'explanation' }, finish_reason: 'stop' }] },
            }) +
            '\n\n',
        );
      } else {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ output: { choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] } }));
      }
    });
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
    const endpoint = ws?.url || 'http://127.0.0.1:' + (http.address() as any).port;
    const app = await electron.launch({
      executablePath: process.env.ENLUMOR_TEST_APP,
      args: [...(process.env.ENLUMOR_TEST_APP ? [] : [root]), '--user-data-dir=' + path.join(folder, protocol)],
      env: { ...process.env, ENLUMOR_PYTHON: python },
    });
    try {
      const page = await app.firstWindow();
      await page.getByRole('button', { name: '模型设置', exact: true }).click();
      await page.getByText('高级设置', { exact: true }).click();
      await page.getByLabel('协议', { exact: true }).selectOption(protocol, { timeout: 2000 });
      await page.getByLabel('配置名称', { exact: true }).fill('Native fixture');
      await page.getByLabel('接口地址', { exact: true }).fill(endpoint);
      await page.getByLabel('模型 ID', { exact: true }).fill(protocol === 'spark' ? 'lite' : 'qwen-fixture');
      await page.getByLabel('API 密钥', { exact: true }).fill('fixture-key');
      if (protocol === 'spark') {
        await page.getByLabel('Spark APPID', { exact: true }).fill('fixture-app');
        await page.getByLabel('Spark APISecret', { exact: true }).fill('fixture-secret');
      }
      await page.getByRole('button', { name: '保存配置', exact: true }).click();
      await expect(page.getByText('配置已保存', { exact: true })).toBeVisible();
      const profiles = await page.evaluate(() => window.enlumor.listAiProfiles());
      expect(JSON.stringify(profiles)).not.toContain('fixture-secret');
      expect(JSON.stringify(profiles)).not.toContain('fixture-key');
      await page.getByRole('button', { name: '测试连接', exact: true }).click();
      await expect(page.getByText('连接测试成功', { exact: true })).toBeVisible();
      expect(received).toBeDefined();
      if (protocol === 'spark') {
        await expect(page.getByLabel('Spark APISecret', { exact: true })).toHaveValue('');
        const evidence = process.env.ENLUMOR_EVIDENCE_DIR || 'evidence/native-apis';
        mkdirSync(evidence, { recursive: true });
        await page.screenshot({ path: path.join(evidence, 'spark-settings.png') });
      }
      await page.keyboard.press('Escape');
    } finally {
      await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
      await ws?.close();
      http.closeAllConnections();
      await new Promise<void>((r) => http.close(() => r()));
    }
  });
