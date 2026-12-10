import { afterEach, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { mkdtempSync, readFileSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { EditingIpc, registerEditingIpc, validateEditingProfile } from '../src/main/editing-ipc';
import { openEditingWorkspace } from '../src/main/editing-workspace';
import { editingFixture, freeNote } from './helpers/editing-fixtures';
import { EditingController } from '../src/renderer/editing-controller';
const clean: (() => void)[] = [];
afterEach(() =>
  clean
    .splice(0)
    .reverse()
    .forEach((f) => f()),
);
async function fixture() {
  const f = editingFixture();
  clean.push(f.cleanup);
  const o = await openEditingWorkspace(f.file);
  clean.push(() => o.workspace.close());
  let release: () => void = () => {};
  let blocked = false;
  const sources = {
    resolveEnvironment: async (_c: unknown, s: AbortSignal) => {
      if (blocked) await new Promise<void>((r) => (release = r));
      if (s.aborted) throw Error('PDF_CANCELED');
      return { pageBounds: [[0, 0, 400, 500]] as [number, number, number, number][], anchors: [] };
    },
    preparePage: async () => {},
    convertLegacyPage: async () => {},
    prepareAnchor: async () => {
      throw Error('not used');
    },
    reanchorLegacy: async () => {},
  };
  const service = new EditingIpc(o.workspace, o.edits, sources);
  return { ...f, ...o, service, block: () => (blocked = true), release: () => release() };
}
it('default registers only disabled capability; preview registers fixed narrow channels', () => {
  const names: string[] = [];
  registerEditingIpc((n) => names.push(n), null);
  expect(names).toEqual(['editing:capabilities']);
  const m: string[] = [];
  registerEditingIpc((n) => m.push(n), {} as EditingIpc);
  expect(m).toEqual([
    'editing:capabilities',
    'editing:activate',
    'editing:view',
    'editing:view-delta',
    'editing:page',
    'editing:anchor',
    'editing:execute',
    'editing:cancel',
    'editing:receipt',
    'editing:legacy-reanchor',
  ]);
});
it('rejects unauthorized profiles before database or directories are created', () => {
  const personal = resolve('C:/Users/woola/AppData/Roaming/Enlumor');
  for (const customData of [
    '',
    'relative',
    personal,
    resolve('.cache/../release/profile'),
    resolve('.cache/v051-wave-a-package/profile'),
  ])
    expect(() => validateEditingProfile(customData, resolve('.'), personal)).toThrow('EDITING_PROFILE_REQUIRED');
  const dir = mkdtempSync(join(tmpdir(), 'enlumor-profile-'));
  expect(validateEditingProfile(join(dir, 'nested'), resolve('.'), personal)).toBe(join(dir, 'nested'));
});
it('resolves junction ancestors before accepting isolated profile paths', () => {
  const f = editingFixture();
  clean.push(f.cleanup);
  const disallowed = mkdtempSync(join(tmpdir(), 'personal-profile-'));
  const link = join(f.dir, 'junction');
  symlinkSync(disallowed, link, 'junction');
  expect(() => validateEditingProfile(join(link, 'new-child'), resolve('.'), disallowed)).toThrow(
    'EDITING_PROFILE_REQUIRED',
  );
});
it('issues context and rejects identity/extra keys, invalid page, stale session; receipt is durable', async () => {
  const f = await fixture(),
    session = await f.service.activate(f.doc.id);
  expect(session!.context).toMatchObject({ documentId: f.doc.id, fingerprint: f.doc.fingerprint });
  const req = { requestId: 'one', context: session!.context, command: structuredClone(freeNote) };
  for (const bad of [
    { sessionId: session!.sessionId, request: req, actor: { kind: 'user', id: 'fake' } },
    { sessionId: 'fake', request: req },
    { sessionId: session!.sessionId, request: { ...req, context: { ...req.context, revision: 999 } } },
  ])
    await expect(f.service.execute(bad)).rejects.toThrow();
  await expect(f.service.page({ sessionId: session!.sessionId, requestId: 'page', pageIndex: NaN })).rejects.toThrow();
  expect(await f.service.execute({ sessionId: session!.sessionId, request: req })).toMatchObject({
    status: 'committed',
  });
  await f.service.activate(null);
  expect(await f.service.receipt(req)).toMatchObject({ status: 'committed' });
  expect(f.workspace.db.prepare('select count(*) as n from edit_marks').get()!.n).toBe(1);
  expect(readFileSync(f.source, 'utf8')).toBe('%PDF synthetic fixture bytes');
});
it('aborts source resolution on document switch with no writes', async () => {
  const f = await fixture(),
    s = (await f.service.activate(f.doc.id))!;
  f.block();
  const p = f.service.execute({
    sessionId: s.sessionId,
    request: { requestId: 'switch', context: s.context, command: structuredClone(freeNote) },
  });
  await Promise.resolve();
  await f.service.activate(null);
  f.release();
  expect(await p).toMatchObject({ status: 'canceled' });
  expect(f.edits.readSnapshot(s.context).marks).toEqual([]);
});
it('controller keeps fixed request and late committed receipt without replacing another view', async () => {
  const f = await fixture();
  const second = join(f.dir, 'second.pdf');
  writeFileSync(second, 'different synthetic PDF');
  const secondDoc = f.workspace.register(second, 1);
  const views: string[] = [];
  let finish: (x: any) => void = () => {};
  let request: any;
  const bridge: any = {
    activateEditingDocument: (id: string | null) => f.service.activate(id).then((value) => ({ ok: true, value })),
    getEditingView: (id: string) => f.service.view(id).then((value) => ({ ok: true, value })),
    executeUserEdit: async (input: any) => {
      request = input.request;
      const value = await f.service.execute(input);
      return new Promise((r) => (finish = () => r({ ok: true, value })));
    },
    getUserEditReceipt: async (r: any) => ({ ok: true, value: await f.service.receipt(r) }),
    cancelUserEdit: async () => ({ ok: true, value: undefined }),
  };
  const c = new EditingController(bridge, (v) => views.push(v.context.documentId));
  await c.activate(f.doc.id);
  const p = c.submit(JSON.parse(JSON.stringify(freeNote)));
  await new Promise((r) => setTimeout(r, 10));
  await c.activate(secondDoc.id);
  finish(null);
  expect(await p).toMatchObject({ status: 'committed' });
  expect(c.currentSession!.context).toMatchObject({ documentId: secondDoc.id, fingerprint: secondDoc.fingerprint });
  expect(views).toEqual([f.doc.id, secondDoc.id]);
  expect((await bridge.getUserEditReceipt(request)).value.status).toBe('committed');
});

it('view delta sends only marks whose version the renderer does not hold, and validates what it is told', async () => {
  const f = await fixture(),
    s = (await f.service.activate(f.doc.id))!;
  await f.service.execute({
    sessionId: s.sessionId,
    request: { requestId: 'delta-1', context: s.context, command: structuredClone(freeNote) },
  });
  const full = await f.service.view(s.sessionId);
  const mark = full.marks[0];
  const same = await f.service.viewDelta({ sessionId: s.sessionId, known: { [mark.id]: mark.version } });
  expect(same.marks).toEqual([{ id: mark.id, reuse: true }]);
  expect({ ...same, marks: [] }).toEqual({ ...full, marks: [] });
  const stale = await f.service.viewDelta({ sessionId: s.sessionId, known: { [mark.id]: mark.version + 1 } });
  expect(stale.marks).toEqual(full.marks);
  for (const known of [null, [], { [mark.id]: 1.5 }, { [mark.id]: '1' }, { '': 1 }])
    await expect(f.service.viewDelta({ sessionId: s.sessionId, known })).rejects.toThrow();
  await expect(f.service.viewDelta({ sessionId: s.sessionId })).rejects.toThrow();
  await expect(f.service.viewDelta({ sessionId: 'other', known: {} })).rejects.toThrow('EDIT_STALE');
});
it('controller asks for a delta after its first view and hands on the same full view', async () => {
  const f = await fixture();
  const calls: string[] = [];
  const bridge: any = {
    activateEditingDocument: (id: string | null) => f.service.activate(id).then((value) => ({ ok: true, value })),
    getEditingView: (id: string) => (calls.push('full'), f.service.view(id).then((value) => ({ ok: true, value }))),
    getEditingViewDelta: (v: any) => (
      calls.push('delta:' + Object.keys(v.known).length),
      f.service.viewDelta(v).then((value) => ({ ok: true, value }))
    ),
    executeUserEdit: async (input: any) => ({ ok: true, value: await f.service.execute(input) }),
  };
  const views: any[] = [];
  const c = new EditingController(bridge, (v) => views.push(v));
  await c.activate(f.doc.id);
  await c.submit(JSON.parse(JSON.stringify(freeNote)));
  await c.submit(JSON.parse(JSON.stringify({ ...freeNote, note: 'second' })));
  expect(calls).toEqual(['full', 'delta:0', 'delta:1']);
  const last = views.at(-1);
  expect(last).toEqual(await f.service.view(c.currentSession!.sessionId));
  expect(last.marks[0]).toBe(views[1].marks[0]);
});
