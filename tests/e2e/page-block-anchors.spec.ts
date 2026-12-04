import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root = path.resolve('.'),
  folder = mkdtempSync(path.join(tmpdir(), 'enlumor-page-block-')),
  python = path.join(root, '.venv/Scripts/python.exe'),
  source = path.join(folder, '阅读块.pdf');
execFileSync(python, [
  '-c',
  `import pymupdf as f;d=f.open()
for rotation in (0,90,180,270):
 p=d.new_page(width=640,height=840)
 for x,word in ((65,'left'),(345,'right')):
  p.insert_text((x,120),'Repeated evidence',fontsize=14);p.insert_text((x,142),word+' context',fontsize=14)
 p.set_cropbox(f.Rect(25,35,615,805));p.set_rotation(rotation)
p=d.new_page(width=480,height=640);pix=f.Pixmap(f.csGRAY,8,8,bytes([160])*64,False);p.insert_image(p.rect,stream=pix.tobytes('png'));d.save(${JSON.stringify(source)})`,
]);
for (const displayScale of [1.5, 2])
  test(`page blocks retain right-column occurrence through crop source rotation zoom at display scale ${displayScale} without permanent annotations`, async () => {
    test.setTimeout(90000);
    const app = await electron.launch({
      executablePath: process.env.ENLUMOR_TEST_APP,
      args: [
        ...(process.env.ENLUMOR_TEST_APP ? [] : [root]),
        '--user-data-dir=' + path.join(folder, 'profile-' + displayScale),
        '--force-device-scale-factor=' + displayScale,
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
      await page.getByLabel('阅读模式', { exact: true }).selectOption('single');
      for (let n = 1; n <= 4; n++) {
        const input = page.getByLabel('跳转页码', { exact: true });
        await input.fill(String(n));
        await input.press('Enter');
        await page.getByRole('button', { name: '适页', exact: true }).click();
        await expect(page.locator(`.page[data-page-number="${n}"] .textLayer span`).first()).toBeVisible();
        // Opened once, the side-by-side list follows the page instead of closing.
        if (n === 1) await page.getByRole('button', { name: '逐段对照', exact: true }).click({ timeout: 2500 });
        await expect(page.getByRole('region', { name: '逐段对照' })).toContainText(`第 ${n} 页`);
        await expect(page.locator('.page-block-list [data-block-id]')).toHaveCount(2);
        await expect(page.getByRole('button', { name: '定位第 2 段', exact: true })).toContainText('right context');
        await page.getByRole('button', { name: '定位第 2 段', exact: true }).click();
        await expect(page.locator('.flash')).toHaveCount(2);
        const aligned = await page
          .locator(`.page[data-page-number="${n}"] .textLayer span`)
          .filter({ hasText: 'Repeated evidence' })
          .nth(1)
          .evaluate((el) => {
            const r = el.getBoundingClientRect(),
              x = (r.left + r.right) / 2,
              y = (r.top + r.bottom) / 2;
            return [...document.querySelectorAll('.flash')].some((mark) => {
              const b = mark.getBoundingClientRect();
              return x >= b.left - 2 && x <= b.right + 2 && y >= b.top - 2 && y <= b.bottom + 2;
            });
          });
        expect(aligned).toBe(true);
        await expect(page.locator('[data-testid="annotation-item"]')).toHaveCount(0);
      }
      const input = page.getByLabel('跳转页码', { exact: true });
      await input.fill('5');
      await input.press('Enter');
      await expect(page.locator('.page-block-list')).toContainText('当前页没有可用的段落');
      await expect(page.locator('.page-block-list [data-block-id]')).toHaveCount(0);
      const evidence = process.env.ENLUMOR_EVIDENCE_DIR || 'evidence/cruise-blocks';
      mkdirSync(evidence, { recursive: true });
      await page.screenshot({ path: path.join(evidence, 'scan-blocks.png') });
    } finally {
      await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    }
  });
