import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
const root = path.resolve('.'),
  folder = mkdtempSync(path.join(tmpdir(), 'enlumor-ai-settings-'));
async function launch(name: string) {
  return electron.launch({
    executablePath: process.env.ENLUMOR_TEST_APP,
    args: [...(process.env.ENLUMOR_TEST_APP ? [] : [root]), '--user-data-dir=' + path.join(folder, name)],
  });
}
test('model settings save masked configuration and preserve it after restart', async () => {
  let app = await launch('persist');
  try {
    let page = await app.firstWindow();
    await page.getByRole('button', { name: '模型设置', exact: true }).click({ timeout: 2500 });
    await page.getByText('高级设置', { exact: true }).click();
    await page.getByLabel('配置名称', { exact: true }).fill('我的模型');
    await page.getByLabel('模型 ID', { exact: true }).fill('fixture-model');
    await page.getByLabel('API 密钥', { exact: true }).fill('fixture-only-private-key');
    await page.getByRole('button', { name: '保存配置', exact: true }).click();
    await expect(page.getByText('配置已保存', { exact: true })).toBeVisible();
    const evidence = process.env.ENLUMOR_EVIDENCE_DIR || 'evidence/cruise-protocols';
    mkdirSync(evidence, { recursive: true });
    await page.screenshot({ path: path.join(evidence, 'model-settings.png') });
    const views = await page.evaluate(() => window.enlumor.listAiProfiles());
    expect(views.ok).toBe(true);
    expect(JSON.stringify(views)).not.toContain('fixture-only-private-key');
    if (!views.ok) throw Error('profiles');
    expect(views.value[0].hasCredential).toBe(true);
    await app.close();
    app = await launch('persist');
    page = await app.firstWindow();
    await page.getByRole('button', { name: '模型设置', exact: true }).click();
    await page.getByText('高级设置', { exact: true }).click();
    await page.getByLabel('已有配置', { exact: true }).selectOption(views.value[0].id);
    await expect(page.getByLabel('模型 ID', { exact: true })).toHaveValue('fixture-model');
    await expect(page.getByLabel('API 密钥', { exact: true })).toHaveValue('');
    await page.getByRole('button', { name: '删除配置', exact: true }).click();
    await expect(page.getByText('配置已删除', { exact: true })).toBeVisible();
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  }
});
test('connection test uses only fixed text and modal errors retain the editable draft', async () => {
  let received: any;
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') {
      res.writeHead(503);
      res.end('models unavailable');
      return;
    }
    let raw = '';
    for await (const c of req) raw += c;
    received = JSON.parse(raw);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = 'http://127.0.0.1:' + (server.address() as any).port + '/v1';
  const app = await launch('test');
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: '模型设置', exact: true }).click({ timeout: 2500 });
    await page.getByText('高级设置', { exact: true }).click();
    await page.getByLabel('配置名称', { exact: true }).fill('本地测试');
    await page.getByLabel('接口地址', { exact: true }).fill(endpoint);
    await page.getByLabel('模型 ID', { exact: true }).fill('fixture');
    await page.getByRole('button', { name: '保存配置', exact: true }).click();
    await expect(page.getByText('配置已保存', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '测试连接', exact: true }).click();
    await expect(page.getByText('连接测试成功', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '读取模型列表', exact: true }).click({ timeout: 2500 });
    await expect(page.locator('.ai-settings [role="alert"]')).toContainText('AI_HTTP_503');
    await expect(page.getByLabel('模型 ID', { exact: true })).toHaveValue('fixture');
    expect(received.messages).toEqual([
      { role: 'system', content: 'Connection test. Reply with OK only.' },
      { role: 'user', content: 'OK' },
    ]);
    await page.getByLabel('接口地址', { exact: true }).fill('http://remote.example/v1');
    await page.getByRole('button', { name: '保存配置', exact: true }).click();
    await expect(page.getByText('请填写有效的安全接口地址；本地服务可使用 HTTP / WS', { exact: true })).toBeVisible();
    await expect(page.getByLabel('接口地址', { exact: true })).toHaveValue('http://remote.example/v1');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '模型设置', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '模型设置', exact: true })).toBeFocused();
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
