import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Workspace } from '../../src/main/workspace';
const root = path.resolve('.'),
  folder = mkdtempSync(path.join(tmpdir(), 'enlumor-editing-workflow-')),
  python = path.join(root, '.venv/Scripts/python.exe'),
  source = path.join(folder, '中文 source with spaces.pdf');
execFileSync(python, [
  '-c',
  `import pymupdf as f;d=f.open();[(lambda p:(p.insert_text((48,72),'Production editing source'),p.insert_text((48,120),'Second source line'),p.add_text_annot((300,160),'Native PDF note')))(d.new_page(width=480,height=700)) for i in range(3)];d.save(${JSON.stringify(source)})`,
]);
const hash = () => createHash('sha256').update(readFileSync(source)).digest('hex');
const evidence = process.env.ENLUMOR_EVIDENCE_DIR || 'evidence/editing-production-integration';
mkdirSync(evidence, { recursive: true });
async function launch(profile: string) {
  const app = await electron.launch({
    executablePath: process.env.ENLUMOR_TEST_APP,
    args: [...(process.env.ENLUMOR_TEST_APP ? [] : [root]), '--editing-preview', '--user-data-dir=' + profile],
    env: { ...process.env, ENLUMOR_PYTHON: python },
  });
  await app.evaluate(({ dialog }, source) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
  }, source);
  return { app, page: await app.firstWindow() };
}
async function open(page: Page) {
  await page.getByRole('button', { name: '打开 PDF', exact: true }).first().click();
  await expect(page.locator('.textLayer span').first()).toBeVisible();
}
function sql(profile: string, query: string) {
  const db = new DatabaseSync(path.join(profile, 'workspace.sqlite'), { readOnly: true });
  try {
    return db.prepare(query).all();
  } finally {
    db.close();
  }
}
async function select(page: Page, index = 0) {
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  const span = page.locator('.page[data-page-number="1"] .textLayer span').nth(index);
  const b = (await span.boundingBox())!;
  await page.mouse.move(b.x + 1, b.y + b.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 1, b.y + b.height * 0.5, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator('.selection-preview')).toContainText('source');
}
async function stop(app: ElectronApplication) {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
}
test('preview real tools commit to SQL and visible PDF, preserve history across reopening and block stale export', async () => {
  test.setTimeout(120000);
  const profile = path.join(folder, 'seven-tools'),
    original = hash();
  let { app, page } = await launch(profile);
  try {
    await open(page);
    expect(await page.evaluate(async () => window.enlumor.getEditingCapabilities())).toEqual({
      ok: true,
      value: { enabled: true },
    });
    for (const [label, selector] of [
      ['高亮选区', '.mark.highlight'],
      ['下划线选区', '.underline-line'],
      ['删除线选区', '.strikeout-line'],
    ] as const) {
      await select(page);
      await page.getByRole('button', { name: label, exact: true }).click();
      await expect(page.locator(selector)).toHaveCount(1);
      await expect(page.getByRole('status')).toContainText('已保存');
      expect(sql(profile, 'select count(*) n from edit_marks')[0].n).toBeGreaterThan(0);
    }
    await select(page, 1);
    await page.getByRole('button', { name: '添加便签', exact: true }).click();
    await page.getByRole('textbox', { name: '便签内容' }).fill('Persistent thought');
    await page.getByRole('button', { name: '保存便签', exact: true }).click();
    await expect(page.locator('.mark.note')).toHaveCount(1);
    const bounds = (await page.locator('.page[data-page-number="1"]').boundingBox())!;
    for (const [label, type, y] of [
      ['绘制直线', 'line', 220],
      ['绘制箭头', 'arrow', 260],
      ['绘制画笔', 'ink', 300],
    ] as const) {
      await page.getByRole('button', { name: label, exact: true }).click();
      await page.mouse.move(bounds.x + 80, bounds.y + y);
      await page.mouse.down();
      await page.mouse.move(bounds.x + 180, bounds.y + y + 20, { steps: 12 });
      await page.mouse.up();
      await expect(page.locator('.drawn-' + type)).toHaveCount(1);
    }
    expect(sql(profile, 'select count(*) n from edit_marks')[0].n).toBe(7);
    expect(sql(profile, 'select count(*) n from annotations')[0].n).toBe(0);
    await page.getByLabel('批注颜色').fill('#326352');
    await page.locator('.annotation-card').first().getByRole('button', { name: '应用颜色', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('已保存');
    expect(sql(profile, "select count(*) n from edit_marks where json_extract(payload,'$.color')='#326352'")[0].n).toBe(
      1,
    );
    const noteCard = page.locator('.annotation-card').filter({ has: page.locator('.note-content') });
    await noteCard.getByRole('button', { name: '编辑', exact: true }).click();
    await page.getByLabel('便签内容').fill('Updated persisted thought');
    await page.getByRole('button', { name: '保存便签', exact: true }).click();
    await expect(noteCard.locator('.note-content')).toHaveText('Updated persisted thought');
    expect(
      sql(
        profile,
        "select count(*) n from edit_marks where json_extract(payload,'$.note')='Updated persisted thought'",
      )[0].n,
    ).toBe(1);
    const first = page.locator('.annotation-card').first();
    await first.getByRole('button', { name: '隐藏', exact: true }).click();
    await expect(page.locator('.mark.highlight')).toHaveCount(0);
    await first.getByRole('button', { name: '显示', exact: true }).click();
    await expect(page.locator('.mark.highlight')).toHaveCount(1);
    await first.getByRole('button', { name: '固定', exact: true }).click();
    await expect(first).toContainText('已固定');
    // Export writes the seven marks as they are now (recoloured, edited note), beside the source PDF's own native notes.
    const exported = path.join(folder, 'seven-tools-export.pdf');
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
    }, exported);
    await page.getByRole('button', { name: '导出批注 PDF', exact: false }).click();
    await expect(page.getByRole('status')).toContainText('导出完成');
    const written = JSON.parse(
      execFileSync(
        python,
        [
          '-c',
          'import pymupdf as f,sys,json;d=f.open(sys.argv[1]);print(json.dumps([[a.type[1],a.info["title"],a.info["content"],"#%02x%02x%02x"%tuple(round(c*255) for c in a.colors["stroke"]) if a.colors["stroke"] else ""] for p in d for a in p.annots()]))',
          exported,
        ],
        { encoding: 'utf8' },
      ),
    ) as string[][];
    const ours = written.filter((a) => a[1] === 'Enlumor');
    expect(ours.map((a) => a[0]).sort()).toEqual([
      'Highlight',
      'Ink',
      'Line',
      'Line',
      'StrikeOut',
      'Text',
      'Underline',
    ]);
    expect(ours.some((a) => a[3] === '#326352')).toBe(true);
    expect(ours.find((a) => a[0] === 'Text')![2]).toBe('Updated persisted thought');
    expect(written.filter((a) => a[1] !== 'Enlumor')).toHaveLength(3);
    await page.screenshot({ path: path.join(evidence, 'TASK2-seven-tools.png') });
    expect(hash()).toBe(original);
    const receipts = sql(profile, 'select count(*) n from edit_receipts')[0].n;
    await Promise.all([
      app.waitForEvent('close'),
      app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()).catch(() => {}),
    ]);
    ({ app, page } = await launch(profile));
    await expect(page.locator('.annotation-card')).toHaveCount(7);
    await expect(page.locator('.drawn-ink')).toHaveCount(1);
    await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled();
    expect(sql(profile, 'select count(*) n from edit_receipts')[0].n).toBe(receipts);
  } finally {
    await stop(app);
  }
});
test('preview free note and explicit ordinary anchor replacement use separate placement and durable versions', async () => {
  const profile = path.join(folder, 'anchors');
  const { app, page } = await launch(profile);
  try {
    await open(page);
    await page.getByRole('button', { name: '自由便签', exact: true }).click();
    await page.getByLabel('便签内容').fill('No text anchor');
    await page.getByRole('button', { name: '保存便签', exact: true }).click();
    await expect(page.locator('.mark.note')).toHaveCount(1);
    expect(JSON.parse(String(sql(profile, 'select payload from edit_marks')[0].payload)).anchorId).toBeNull();
    await page
      .locator('.page[data-page-number="1"] .textLayer span')
      .first()
      .evaluate((el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        const selection = getSelection()!;
        selection.removeAllRanges();
        selection.addRange(r);
        document.querySelector('#viewerContainer')!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      });
    await expect(page.locator('.selection-preview')).toContainText('source');
    await page.getByRole('button', { name: '高亮选区', exact: true }).click();
    await expect(page.locator('.mark.highlight')).toHaveCount(1);
    await expect(page.getByRole('status')).toContainText('已保存');
    await select(page, 1);
    const card = page.locator('.annotation-card').last();
    await card.getByRole('button', { name: '更换原文', exact: true }).click();
    await expect(page.locator('.anchor-replace')).toContainText('Production editing source');
    await expect(page.locator('.anchor-replace')).toContainText('Second source line');
    await page.getByRole('button', { name: '确认更换原文', exact: true }).click();
    await expect(card.locator('.annotation-source')).toContainText('Second source line');
    expect(
      JSON.parse(
        String(
          sql(profile, "select payload from edit_marks where json_extract(payload,'$.type')='highlight'")[0].payload,
        ),
      ).version,
    ).toBe(2);
    await expect(page.locator('.mark.highlight')).toHaveCount(1);
    await page.screenshot({ path: path.join(evidence, 'TASK2-free-note-anchor-replacement.png') });
  } finally {
    await stop(app);
  }
});
test('preview old unconverted export is honest and original PDF/native annotation remain unchanged', async () => {
  const profile = path.join(folder, 'old-export');
  mkdirSync(profile, { recursive: true });
  const w = new Workspace(path.join(profile, 'workspace.sqlite')),
    d = w.register(source, 3);
  w.apply({
    documentId: d.id,
    deletes: [],
    upserts: [
      {
        id: 'old-export',
        documentId: d.id,
        fingerprint: d.fingerprint,
        type: 'highlight',
        author: 'user',
        pageIndex: 0,
        color: '#123456',
        note: '',
        quote: 'not the source quote',
        quads: [[48, 642, 190, 642, 48, 622, 190, 622]],
      },
    ],
  });
  w.close();
  const original = hash(),
    target = path.join(folder, 'old-export.pdf');
  const { app, page } = await launch(profile);
  try {
    await app.evaluate(({ dialog }, target) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
    }, target);
    await open(page);
    await expect(page.locator('.editing-source')).toContainText('只读');
    await page.getByRole('button', { name: '导出批注 PDF', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('导出完成');
    expect(readFileSync(target).length).toBeGreaterThan(0);
    expect(hash()).toBe(original);
    expect(sql(profile, 'select count(*) n from edit_marks')[0].n).toBe(0);
    await expect(page.locator('.annotationLayer .textAnnotation').first()).toBeVisible();
  } finally {
    await stop(app);
  }
});
test('lost post-COMMIT reply recovers receipt without duplicate request; source preparation cancels on session switch', async () => {
  const profile = path.join(folder, 'receipts');
  const { app, page } = await launch(profile);
  try {
    await open(page);
    await app.evaluate(({ ipcMain }: any) => {
      const original = ipcMain._invokeHandlers.get('editing:execute');
      let first = true;
      (globalThis as any).executeCount = 0;
      ipcMain.removeHandler('editing:execute');
      ipcMain.handle('editing:execute', async (e: any, v: any) => {
        (globalThis as any).executeCount++;
        const reply = await original(e, v);
        if (first) {
          first = false;
          throw Error('lost IPC reply after real COMMIT');
        }
        return reply;
      });
    });
    await select(page);
    await page.getByRole('button', { name: '高亮选区', exact: true }).click();
    await expect(page.getByRole('button', { name: '重试保存', exact: true })).toBeVisible();
    expect(sql(profile, 'select count(*) n from edit_marks')[0].n).toBe(1);
    await page.getByRole('button', { name: '重试保存', exact: true }).click();
    await expect(page.locator('.mark.highlight')).toHaveCount(1);
    await expect(page.getByRole('status')).toContainText('已保存');
    expect(await app.evaluate(() => (globalThis as any).executeCount)).toBe(1);
    const result = await page.evaluate(async () => {
      const docs = await window.enlumor.listDocuments();
      if (!docs.ok) throw Error('docs');
      const active = await window.enlumor.activateEditingDocument(docs.value[0].id);
      if (!active.ok || !active.value) throw Error('session');
      const s = active.value;
      const pending = window.enlumor.prepareEditingAnchor({
        sessionId: s.sessionId,
        requestId: crypto.randomUUID(),
        candidate: {
          pageIndex: 2,
          quote: 'Production editing source',
          quads: [[48, 642, 190, 642, 48, 622, 190, 622]],
        },
      });
      await window.enlumor.activateEditingDocument(null);
      return pending;
    });
    expect(result.ok).toBe(false);
    expect(sql(profile, 'select count(*) n from edit_anchors where pageIndex=2')[0].n).toBe(0);
    await page.locator('.recent>button').first().click();
    await expect(page.locator('.mark.highlight')).toHaveCount(1);
  } finally {
    await stop(app);
  }
});
test('v4 conversion preserves original rows, readonly legacy explicit reanchor audit, native PDF annotations stay separate', async () => {
  test.setTimeout(90000);
  const profile = path.join(folder, 'legacy');
  mkdirSync(profile, { recursive: true });
  const w = new Workspace(path.join(profile, 'workspace.sqlite'));
  const d = w.register(source, 3);
  const base = {
    documentId: d.id,
    fingerprint: d.fingerprint,
    type: 'highlight' as const,
    author: 'user' as const,
    pageIndex: 0,
    color: '#123456',
    note: 'old',
    quads: [[48, 642, 190, 642, 48, 622, 190, 622]],
  };
  w.apply({
    documentId: d.id,
    upserts: [
      { ...base, id: 'verified-legacy', quote: 'Production editing source' },
      { ...base, id: 'failed-legacy', quote: 'Obsolete wording' },
    ],
    deletes: [],
  });
  w.close();
  const original = hash();
  const { app, page } = await launch(profile);
  try {
    await open(page);
    await expect(page.locator('.annotation-card')).toHaveCount(2);
    await expect(page.locator('[data-mark-id="verified-legacy"]')).toContainText('已保存');
    await expect(page.locator('[data-mark-id="verified-legacy"]')).toContainText('已固定');
    const failed = page.locator('[data-mark-id="failed-legacy"]');
    await expect(failed).toContainText('只读');
    await expect(failed.getByRole('button', { name: '删除', exact: true })).toBeDisabled();
    expect(sql(profile, 'select count(*) n from annotations')[0].n).toBe(2);
    expect(sql(profile, 'select count(*) n from edit_marks')[0].n).toBe(1);
    await select(page, 1);
    await failed.getByRole('button', { name: '重新定位', exact: true }).click();
    await expect(page.locator('.legacy-reanchor')).toContainText('Obsolete wording');
    await expect(page.locator('.legacy-reanchor')).toContainText('Second source line');
    await page.getByRole('button', { name: '确认兼容转换', exact: true }).click();
    await expect(failed).toContainText('已保存');
    await expect(failed).not.toContainText('只读');
    expect(sql(profile, 'select count(*) n from edit_marks')[0].n).toBe(2);
    expect(sql(profile, 'select count(*) n from annotations')[0].n).toBe(2);
    const audit = JSON.parse(
      String(
        sql(profile, "select auditPayload from edit_legacy_imports where legacyId='failed-legacy'")[0].auditPayload,
      ),
    );
    expect(audit.before.quote).toBe('Obsolete wording');
    expect(audit.after.quote).toBe('Second source line');
    expect(sql(profile, 'select count(*) n from edit_operations')[0].n).toBe(0);
    await expect(page.locator('.annotationLayer .textAnnotation').first()).toBeVisible();
    await page.screenshot({ path: path.join(evidence, 'TASK2-legacy-reanchor.png') });
    expect(hash()).toBe(original);
  } finally {
    await stop(app);
  }
});
test('real IPC rejects extra identity, stale revisions, unknown commands and subframe sender; cross-page batch has one history group', async () => {
  const profile = path.join(folder, 'ipc');
  const { app, page } = await launch(profile);
  try {
    await open(page);
    const result = await page.evaluate(async () => {
      const b = window.enlumor,
        docs = await b.listDocuments();
      if (!docs.ok) throw Error('docs');
      const active = await b.activateEditingDocument(docs.value[0].id);
      if (!active.ok || !active.value) throw Error('session');
      const s = active.value,
        request = {
          requestId: 'batch',
          context: s.context,
          command: {
            type: 'apply_edit_batch',
            operations: [0, 2].map((pageIndex) => ({
              type: 'create_mark',
              markType: 'note',
              pageIndex,
              color: '#123456',
              note: 'batch',
              geometry: { quads: [[40, 80, 60, 80, 40, 60, 60, 60]] },
            })),
          },
        };
      const bad = [];
      for (const value of [
        { sessionId: s.sessionId, request, actor: { kind: 'user', id: 'forged' } },
        { sessionId: s.sessionId, request: { ...request, context: { ...s.context, revision: 999 } } },
        {
          sessionId: s.sessionId,
          request: { ...request, command: { type: 'arbitrary_sql', sql: 'delete from documents' } },
        },
        {
          sessionId: s.sessionId,
          request: {
            ...request,
            command: {
              type: 'create_mark',
              markType: 'note',
              pageIndex: 0,
              note: '',
              color: '#123456',
              path: 'C:/target',
            },
          },
        },
      ])
        bad.push(await b.executeUserEdit(value as any));
      const committed = await b.executeUserEdit({ sessionId: s.sessionId, request: request as any });
      const view = await b.getEditingView(s.sessionId);
      return { bad, committed, view };
    });
    expect(result.bad.every((r) => !r.ok || r.value.status !== 'committed')).toBe(true);
    expect(result.committed).toMatchObject({ ok: true, value: { status: 'committed' } });
    expect(result.view).toMatchObject({ ok: true, value: { history: { undoIds: [expect.any(String)] } } });
    expect(sql(profile, 'select count(*) n from edit_marks')[0].n).toBe(2);
    expect(sql(profile, 'select count(*) n from edit_operations')[0].n).toBe(1);
    const sender = await app.evaluate(async ({ ipcMain }: any) =>
      ipcMain._invokeHandlers.get('editing:view')({ sender: {}, senderFrame: {} }, 'anything'),
    );
    expect(sender).toMatchObject({ ok: false, error: { code: 'INVALID_SENDER' } });
    await page.locator('.recent>button').first().click();
    await expect(page.locator('.annotation-card')).toHaveCount(2);
    await expect(page.locator('.mark.note')).toHaveCount(1);
    await page.getByLabel('跳转页码').fill('3');
    await page.getByLabel('跳转页码').press('Enter');
    await expect(page.locator('.page[data-page-number="3"] .mark.note')).toHaveCount(1);
    await page.screenshot({ path: path.join(evidence, 'TASK2-cross-page-batch.png') });
  } finally {
    await stop(app);
  }
});
test('preview geometry, note placement, retry same request, undo/new branch and kill recovery', async () => {
  test.setTimeout(120000);
  const profile = path.join(folder, 'faults'),
    original = hash();
  let { app, page } = await launch(profile);
  try {
    await open(page);
    await select(page);
    await page.getByRole('button', { name: '添加便签', exact: true }).click();
    await page.getByLabel('便签内容').fill('retry the same draft');
    await app.evaluate(({ ipcMain }: any) => {
      const original = ipcMain._invokeHandlers.get('editing:execute');
      let first = true;
      const requests: string[] = [];
      (globalThis as any).editingRequests = requests;
      ipcMain.removeHandler('editing:execute');
      ipcMain.handle('editing:execute', (e: any, v: any) => {
        requests.push(v.request.requestId);
        if (first) {
          first = false;
          return { ok: true, value: { status: 'error', error: { code: 'STORE_BUSY', message: 'STORE_BUSY' } } };
        }
        return original(e, v);
      });
    });
    await page.getByRole('button', { name: '保存便签', exact: true }).click();
    await expect(page.getByLabel('便签内容')).toHaveValue('retry the same draft');
    await page.getByRole('button', { name: '重试保存', exact: true }).last().click();
    await expect(page.locator('.note-dialog')).toHaveCount(0);
    expect(await app.evaluate(() => new Set((globalThis as any).editingRequests).size)).toBe(1);
    expect(sql(profile, 'select count(*) n from edit_receipts')[0].n).toBe(1);
    const card = page.locator('.annotation-card').first();
    await card.getByRole('button', { name: '位置', exact: true }).click();
    await page.getByLabel('横向偏移').fill('24');
    await page.getByLabel('纵向偏移').fill('12');
    await page.getByRole('button', { name: '应用位置', exact: true }).click();
    await expect(page.locator('.editing-geometry')).toHaveCount(0);
    expect(JSON.parse(String(sql(profile, 'select payload from edit_marks')[0].payload)).placement).toEqual({
      dx: 24,
      dy: 12,
    });
    await expect(page.locator('.mark.note')).toHaveCount(1);
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(page.getByRole('button', { name: '重做', exact: true })).toBeEnabled();
    await card.getByRole('button', { name: '固定', exact: true }).click();
    await expect(page.getByRole('button', { name: '重做', exact: true })).toBeDisabled();
    const b = (await page.locator('.page[data-page-number="1"]').boundingBox())!;
    await page.getByRole('button', { name: '绘制箭头' }).click();
    await page.mouse.move(b.x + 70, b.y + 230);
    await page.mouse.down();
    await page.mouse.move(b.x + 170, b.y + 250);
    await page.mouse.up();
    await expect(page.locator('.drawn-arrow')).toHaveCount(1);
    const arrow = page.locator('.annotation-card').last();
    await arrow.getByRole('button', { name: '端点', exact: true }).click();
    await page.getByLabel('端点坐标').fill('80,450,200,420');
    await page.getByRole('button', { name: '应用位置', exact: true }).click();
    await expect(page.locator('.editing-geometry')).toHaveCount(0);
    expect(
      JSON.parse(
        String(sql(profile, "select payload from edit_marks where json_extract(payload,'$.type')='arrow'")[0].payload),
      ).points,
    ).toEqual([80, 450, 200, 420]);
    await page.screenshot({ path: path.join(evidence, 'TASK2-geometry-history.png') });
    const receipts = sql(profile, 'select count(*) n from edit_receipts')[0].n;
    app.process().kill('SIGKILL');
    await app.close().catch(() => {});
    ({ app, page } = await launch(profile));
    await expect(page.locator('.annotation-card')).toHaveCount(2);
    await expect(page.locator('.drawn-arrow')).toHaveCount(1);
    expect(sql(profile, 'select count(*) n from edit_receipts')[0].n).toBe(receipts);
    expect(hash()).toBe(original);
  } finally {
    await stop(app);
  }
});
