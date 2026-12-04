import { test, expect, _electron as electron } from '@playwright/test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root = path.resolve('.'),
  folder = mkdtempSync(path.join(tmpdir(), 'enlumor-dense-')),
  python = path.join(root, '.venv/Scripts/python.exe'),
  source = path.join(folder, 'dense.pdf');
execFileSync(python, [
  '-c',
  `import pymupdf as f;d=f.open();[(lambda p:p.insert_text((48,72),'Dense ink benchmark'))(d.new_page(width=480,height=900)) for i in range(3)];d.save(${JSON.stringify(source)})`,
]);
for (const preview of [false, true])
  for (const count of [30, 300, 1000])
    test(
      `${preview ? 'preview' : 'default'} dense ${count} x 256 points: scroll erase save undo`,
      { tag: '@timing' },
      async () => {
        test.setTimeout(120000);
        const app = await electron.launch({
          executablePath: process.env.ENLUMOR_TEST_APP,
          args: [
            ...(process.env.ENLUMOR_TEST_APP ? [] : [root]),
            ...(preview ? [] : ['--legacy-editing']),
            '--user-data-dir=' + path.join(folder, (preview ? 'preview-' : 'default-') + count),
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
          await page.evaluate(
            async ({ count, preview }) => {
              const docs = await window.enlumor.listDocuments();
              if (!docs.ok) throw Error('docs');
              const doc = docs.value[0];
              const marks = Array.from({ length: count }, (_, i) => {
                const y = 600 + (i % 80),
                  points = Array.from({ length: 256 }, (_, j) => [40 + j * 0.7, y + Math.sin(j * 0.15) * 3]).flat();
                return {
                  id: 'dense-' + i,
                  documentId: doc.id,
                  fingerprint: doc.fingerprint,
                  pageIndex: 0,
                  type: 'ink' as const,
                  author: 'user' as const,
                  color: '#326352',
                  quote: '',
                  note: '',
                  points,
                  quads: [[39, y + 4, 220, y + 4, 39, y - 4, 220, y - 4]],
                };
              });
              if (preview) {
                const active = await window.enlumor.activateEditingDocument(doc.id);
                if (!active.ok || !active.value) throw Error('session');
                const session = active.value;
                for (let i = 0; i < marks.length; i += 64) {
                  const result = await window.enlumor.executeUserEdit({
                    sessionId: session.sessionId,
                    request: {
                      requestId: crypto.randomUUID(),
                      context: session.context,
                      command: {
                        type: 'apply_edit_batch',
                        operations: marks.slice(i, i + 64).map((m) => ({
                          type: 'create_mark',
                          markType: 'ink',
                          pageIndex: 0,
                          color: m.color,
                          note: '',
                          geometry: { quads: m.quads, points: m.points },
                        })),
                      },
                    },
                  });
                  if (!result.ok || result.value.status !== 'committed') throw Error(JSON.stringify(result));
                }
              } else {
                const result = await window.enlumor.applyAnnotationChange({
                  documentId: doc.id,
                  upserts: marks,
                  deletes: [],
                });
                if (!result.ok) throw Error(result.error.message);
              }
            },
            { count, preview },
          );
          await page.locator('.recent>button').first().click();
          await expect(page.locator('.drawn-ink')).toHaveCount(count);
          const scroll = await page.evaluate(async () => {
            const frames: number[] = [];
            let last = performance.now();
            const view = document.querySelector('#viewerContainer')!;
            for (let i = 0; i < 60; i++) {
              await new Promise(requestAnimationFrame);
              const now = performance.now();
              frames.push(now - last);
              last = now;
              view.scrollTop = (i % 12) * 12;
            }
            view.scrollTop = 0;
            frames.sort((a, b) => a - b);
            return frames[Math.floor(frames.length * 0.95)];
          });
          await page.locator('[aria-label="整笔擦除"]').click();
          const b = (await page.locator('.page[data-page-number="1"]').boundingBox())!;
          await page.mouse.move(b.x + 350, b.y + 100);
          await page.mouse.down();
          const metrics = await page.evaluate(
            async ({ x, y }) => {
              const times: number[] = [],
                frames: number[] = [],
                tasks: number[] = [];
              const observer = new PerformanceObserver((list) =>
                tasks.push(...list.getEntries().map((e) => e.duration)),
              );
              observer.observe({ type: 'longtask', buffered: false });
              let last = performance.now();
              for (let i = 0; i < 90; i++) {
                await new Promise(requestAnimationFrame);
                const now = performance.now();
                frames.push(now - last);
                last = now;
                const start = performance.now();
                document.querySelector('#viewerContainer')!.dispatchEvent(
                  new PointerEvent('pointermove', {
                    pointerId: 1,
                    isPrimary: true,
                    clientX: x,
                    clientY: y + (i % 80),
                    bubbles: true,
                  }),
                );
                times.push(performance.now() - start);
              }
              await new Promise(requestAnimationFrame);
              observer.disconnect();
              times.sort((a, b) => a - b);
              frames.sort((a, b) => a - b);
              return {
                pointerP95Ms: times[Math.floor(times.length * 0.95)],
                frameP95Ms: frames[Math.floor(frames.length * 0.95)],
                longTasks: tasks.length,
                worstLongTaskMs: Math.max(0, ...tasks),
              };
            },
            { x: b.x + 350, y: b.y + 100 },
          );
          await page.keyboard.press('Escape');
          await page.mouse.up();
          await expect(page.locator('.drawn-ink')).toHaveCount(count);
          const saveMs = await page.evaluate(async () => {
            const docs = await window.enlumor.listDocuments();
            if (!docs.ok) throw Error('docs');
            const d = docs.value[0],
              t = performance.now();
            const r = await window.enlumor.saveReadingState({
              documentId: d.id,
              fingerprint: d.fingerprint,
              pageIndex: 0,
              offset: 0,
              zoom: 1,
              rotation: 0,
            });
            if (!r.ok) throw Error(r.error.message);
            return performance.now() - t;
          });
          if (preview && process.env.ENLUMOR_PROFILE_INK)
            await app.evaluate(async ({ ipcMain }: any) => {
              const { Session } = process.getBuiltinModule('node:inspector') as any;
              const session = new Session();
              session.connect();
              const post = (name: string) =>
                new Promise<any>((res, rej) => session.post(name, (e: any, r: any) => (e ? rej(e) : res(r))));
              (globalThis as any).inkMainProfile = { session, post, timings: [] };
              for (const channel of ['editing:execute', 'editing:view', 'editing:page']) {
                const original = ipcMain._invokeHandlers.get(channel);
                ipcMain.removeHandler(channel);
                ipcMain.handle(channel, async (e: any, input: any) => {
                  const start = performance.now();
                  try {
                    return await original(e, input);
                  } finally {
                    (globalThis as any).inkMainProfile.timings.push({
                      channel,
                      type: input?.request?.command?.type,
                      ms: performance.now() - start,
                    });
                  }
                });
              }
              await post('Profiler.enable');
              await post('Profiler.start');
            });
          const cdp = process.env.ENLUMOR_PROFILE_INK ? await page.context().newCDPSession(page) : null;
          if (cdp) {
            await cdp.send('Profiler.enable');
            await cdp.send('Profiler.start');
          }
          await page.evaluate(() => {
            const w = window as any;
            w.denseMutationTasks = [];
            w.denseMutationObserver = new PerformanceObserver((list) =>
              w.denseMutationTasks.push(...list.getEntries().map((e) => e.duration)),
            );
            w.denseMutationObserver.observe({ type: 'longtask', buffered: false });
          });
          await page.locator('[aria-label="整笔擦除"]').click();
          const first = await page
            .locator('.drawn-ink polyline')
            .first()
            .evaluate((el) => el.getAttribute('points')!.trim().split(/\s+/)[100].split(',').map(Number));
          await page.mouse.move(b.x + first[0] + 1, b.y + first[1] + 1);
          const retained = await page
            .locator('.drawn-ink')
            .nth(Math.min(50, count - 1))
            .elementHandle();
          const retainedId = await retained!.getAttribute('data-annotation-id');
          const start = Date.now();
          await page.mouse.down();
          await page.mouse.up();
          await expect(page.locator('.drawn-ink')).not.toHaveCount(count);
          await expect(page.locator('.statusbar [role="status"]')).toContainText('已保存');
          await page.locator('.history button').first().click();
          await expect(page.locator('.drawn-ink')).toHaveCount(count);
          const eraseUndoMs = Date.now() - start;
          const reused = await retained!.evaluate(
            (node, id) => node.isConnected && node === document.querySelector('[data-annotation-id="' + id + '"]'),
            retainedId,
          );
          const mutation = await page.evaluate(async () => {
            await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
            const w = window as any;
            w.denseMutationObserver.disconnect();
            return {
              mutationLongTasks: w.denseMutationTasks.length,
              mutationWorstLongTaskMs: Math.max(0, ...w.denseMutationTasks),
            };
          });
          const result = {
            count,
            pointsPerStroke: 256,
            scrollP95Ms: scroll,
            ...metrics,
            saveMs,
            eraseUndoMs,
            ...mutation,
          };
          const evidence = process.env.ENLUMOR_EVIDENCE_DIR || 'evidence/round-six';
          mkdirSync(evidence, { recursive: true });
          writeFileSync(
            path.join(evidence, `TASK2-${preview ? 'preview' : 'default'}-dense-${count}.json`),
            JSON.stringify(result, null, 2),
          );
          console.log('DENSE_INK ' + JSON.stringify(result));
          if (preview && process.env.ENLUMOR_PROFILE_INK) {
            const main = await app.evaluate(async () => {
              const p = (globalThis as any).inkMainProfile;
              const profile = (await p.post('Profiler.stop')).profile;
              p.session.disconnect();
              return { profile, timings: p.timings };
            });
            writeFileSync(path.join(evidence, `TASK2-preview-main-profile-${count}.json`), JSON.stringify(main));
            console.log('MAIN_TIMINGS ' + JSON.stringify(main.timings));
          }
          if (cdp) {
            writeFileSync(
              path.join(evidence, `TASK2-${preview ? 'preview' : 'default'}-profile-${count}.json`),
              JSON.stringify((await cdp.send('Profiler.stop')).profile),
            );
            await cdp.detach();
          }
          expect(eraseUndoMs, 'local end-to-end erase/undo budget').toBeLessThanOrEqual(1000);
          expect(reused, 'unchanged ink SVG should survive commit and undo').toBe(true);
          expect(mutation.mutationWorstLongTaskMs).toBeLessThanOrEqual(50);
          expect(metrics.pointerP95Ms).toBeLessThanOrEqual(8);
          expect(metrics.frameP95Ms).toBeLessThanOrEqual(34);
          expect(scroll).toBeLessThanOrEqual(34);
          expect(saveMs).toBeLessThanOrEqual(20);
          expect(metrics.longTasks).toBe(0);
          const last = page.locator('.annotation-card').last();
          await last.scrollIntoViewIfNeeded();
          await expect(last.locator('.annotation-source')).toBeVisible();
          await last.locator('.annotation-source').focus();
          await expect(last.locator('.annotation-source')).toBeFocused();
          await page.keyboard.press('Enter');
          await expect(page.locator('.flash')).toHaveCount(1);
          await expect(page.locator('.flash')).toBeVisible();
          await expect(page.locator('.drawn-ink')).toHaveCount(count);
        } finally {
          await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
        }
      },
    );
