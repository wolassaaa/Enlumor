import { it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Workspace } from '../src/main/workspace';
import { CruiseSessions } from '../src/main/cruise-sessions';
import { initialCruise, cruiseReducer, type CruiseSession } from '../src/shared/cruise';
const fixture = () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'cruise-session-')),
    file = path.join(folder, 'workspace.sqlite'),
    source = path.join(folder, 'source.pdf');
  writeFileSync(source, 'fixture');
  const w = new Workspace(file),
    d = w.register(source, 2);
  const block = {
    id: 'b1',
    documentId: d.id,
    fingerprint: d.fingerprint,
    pageIndex: 0,
    quote: 'quote',
    quads: [[1, 10, 20, 10, 1, 1, 20, 1]],
  };
  const session: CruiseSession = {
    documentId: d.id,
    fingerprint: d.fingerprint,
    block,
    profileId: 'p',
    mode: 'auto',
    pace: 'normal',
    status: 'paused',
    results: { b1: { text: 'answer', source: { profileId: 'p', name: 'local', model: 'old' } } },
  };
  return { w, d, source, file, session };
};
it('legacy auto rows load manual and paused while results, source and annotations remain intact', () => {
  const f = fixture(),
    s = new CruiseSessions(f.w);
  f.w.db
    .prepare('INSERT INTO cruise_sessions VALUES(?,?)')
    .run(f.d.id, JSON.stringify({ ...f.session, status: 'finished' }));
  const annotations = f.w.db.prepare('SELECT * FROM annotations').all();
  const restored = s.get(f.d.id)!;
  expect(restored).toEqual({ ...f.session, mode: 'manual', status: 'paused' });
  expect(f.w.db.prepare('SELECT * FROM annotations').all()).toEqual(annotations);
  s.save(restored);
  const row = f.w.db.prepare('SELECT payload FROM cruise_sessions WHERE documentId=?').get(f.d.id)!;
  expect(JSON.parse(row.payload as string)).toEqual({ ...f.session, mode: 'manual', status: 'paused' });
  f.w.close();
});
it('legacy auto input saves manual and paused without deleting results', () => {
  const f = fixture(),
    s = new CruiseSessions(f.w);
  s.save({ ...f.session, status: 'finished' });
  const row = f.w.db.prepare('SELECT payload FROM cruise_sessions WHERE documentId=?').get(f.d.id)!;
  expect(JSON.parse(row.payload as string)).toEqual({ ...f.session, mode: 'manual', status: 'paused' });
  f.w.close();
});
it('saves transaction and reopens paused with source model unchanged', () => {
  const f = fixture();
  const sessions = new CruiseSessions(f.w);
  sessions.save(f.session);
  f.w.close();
  const w = new Workspace(f.file);
  expect(new CruiseSessions(w).get(f.d.id)).toEqual({ ...f.session, mode: 'manual' });
  w.close();
});
it('rejects changed fingerprint and missing source rather than replaying old quotes', () => {
  const f = fixture(),
    s = new CruiseSessions(f.w);
  s.save(f.session);
  writeFileSync(f.source, 'replacement');
  expect(() => s.get(f.d.id)).toThrow('SOURCE_CHANGED');
  f.w.close();
});
it('failed write keeps previous acknowledged state; retry works', () => {
  const f = fixture(),
    s = new CruiseSessions(f.w);
  s.save(f.session);
  f.w.db.exec("CREATE TRIGGER fail_cruise BEFORE UPDATE ON cruise_sessions BEGIN SELECT RAISE(ABORT,'injected'); END;");
  expect(() => s.save({ ...f.session, pace: 'fast' })).toThrow('injected');
  expect(s.get(f.d.id)?.pace).toBe('normal');
  f.w.db.exec('DROP TRIGGER fail_cruise');
  s.save({ ...f.session, pace: 'fast' });
  expect(s.get(f.d.id)?.pace).toBe('fast');
  f.w.close();
});
it('schema3 upgrade creates backup containing profile table and prior version', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'cruise-migrate-')),
    file = path.join(folder, 'workspace.sqlite');
  let w = new Workspace(file);
  w.db.exec('DROP TABLE cruise_sessions;PRAGMA user_version=3');
  w.close();
  w = new Workspace(file);
  const backup = new DatabaseSync(file + '.pre-v4.bak', { readOnly: true });
  expect(Number(backup.prepare('PRAGMA user_version').get()!.user_version)).toBe(3);
  expect(backup.prepare("SELECT name FROM sqlite_master WHERE name='ai_profiles'").get()).toBeTruthy();
  expect(Number(w.db.prepare('PRAGMA user_version').get()!.user_version)).toBe(4);
  backup.close();
  w.close();
});
it('bounds persisted answers and anchors; never accepts active restart status', () => {
  const f = fixture(),
    s = new CruiseSessions(f.w);
  expect(() => s.save({ ...f.session, status: 'explaining' } as any)).toThrow('CRUISE_INVALID_SESSION');
  expect(() =>
    s.save({
      ...f.session,
      results: { b1: { text: 'x'.repeat(65537), source: { profileId: 'p', name: 'n', model: 'm' } } },
    }),
  ).toThrow('CRUISE_INVALID_SESSION');
  expect(() => s.save({ ...f.session, block: { ...f.session.block!, fingerprint: 'wrong' } })).toThrow(
    'CRUISE_INVALID_SESSION',
  );
  f.w.close();
});

it('manual finished stays finished while invalid legacy flags remain rejected', () => {
  const f = fixture(),
    s = new CruiseSessions(f.w);
  s.save({ ...f.session, mode: 'manual', status: 'finished' });
  expect(s.get(f.d.id)).toMatchObject({ mode: 'manual', status: 'finished', results: f.session.results });
  for (const changed of [{ mode: 'unknown' }, { pace: 'instant' }, { fingerprint: 'wrong' }])
    expect(() => s.save({ ...f.session, ...changed } as any)).toThrow('CRUISE_INVALID_SESSION');
  f.w.close();
});
