import { it, expect } from 'vitest';
import { Workspace } from '../src/main/workspace';
import { AiProfiles } from '../src/main/ai-profiles';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const box = {
  available: () => true,
  encrypt: (s: string) => Buffer.from(s.split('').reverse().join('')),
  decrypt: (b: Uint8Array) => Buffer.from(b).toString().split('').reverse().join(''),
};
const profile = {
  id: 'local',
  name: '本地模型',
  protocol: 'openai-chat' as const,
  endpoint: 'http://127.0.0.1:12345/v1',
  model: 'fixture',
  credential: { kind: 'api-key' as const, apiKey: 'test-private-key' },
  maxOutputTokens: 256,
  timeoutMs: 1000,
  parameters: {},
};
it('saves encrypted credentials and returns only masked views, preserving key on ordinary edits', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'ai-profiles-')),
    file = path.join(folder, 'state.sqlite');
  let w = new Workspace(file);
  try {
    let profiles = new AiProfiles(w.db, box);
    const view = profiles.save(profile);
    expect(view.hasCredential).toBe(true);
    expect(view.credentialStorage).toBe('encrypted');
    expect(JSON.stringify(profiles.list())).not.toContain('test-private-key');
    expect(JSON.stringify(w.db.prepare('select * from ai_profiles').all())).not.toContain('test-private-key');
    profiles.save({ ...profile, name: 'edited', credential: undefined });
    expect(profiles.resolve('local').credential).toEqual(profile.credential);
    w.close();
    w = new Workspace(file);
    profiles = new AiProfiles(w.db, box);
    expect(profiles.resolve('local').credential).toEqual(profile.credential);
    profiles.delete('local');
    expect(profiles.list()).toHaveLength(0);
  } finally {
    w.close();
  }
});
it('falls back to session credentials without storing plaintext when system encryption is unavailable', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'ai-session-')), 'state.sqlite'),
    w = new Workspace(file);
  try {
    const profiles = new AiProfiles(w.db, { ...box, available: () => false });
    expect(profiles.save(profile).credentialStorage).toBe('session');
    expect(profiles.resolve('local').credential).toEqual(profile.credential);
    expect(w.db.prepare('select secret from ai_profiles').get()!.secret).toBeNull();
    expect(new AiProfiles(w.db, { ...box, available: () => false }).list()[0].hasCredential).toBe(false);
  } finally {
    w.close();
  }
});
it('migration from version2 creates a backup and retains preferences', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'ai-migration-')), 'state.sqlite');
  let w = new Workspace(file);
  w.saveLayout({ left: 208, right: 282, spacing: 24 });
  w.db.exec('DROP TABLE cruise_sessions; DROP TABLE ai_profiles; PRAGMA user_version=2');
  w.close();
  w = new Workspace(file);
  try {
    expect(existsSync(file + '.pre-v3.bak')).toBe(true);
    expect(readFileSync(file + '.pre-v3.bak').length).toBeGreaterThan(0);
    expect(w.layout().spacing).toBe(24);
    expect(Number(w.db.prepare('PRAGMA user_version').get()!.user_version)).toBe(4);
  } finally {
    w.close();
  }
});
it('invalid profile updates retain previously saved metadata and encrypted credential', () => {
  const w = new Workspace(path.join(mkdtempSync(path.join(tmpdir(), 'ai-invalid-')), 'state.sqlite'));
  try {
    const profiles = new AiProfiles(w.db, box);
    profiles.save(profile);
    expect(() => profiles.save({ ...profile, endpoint: 'http://remote.example/v1', name: 'bad' })).toThrow(
      /AI_INVALID/,
    );
    expect(profiles.list()[0].name).toBe(profile.name);
    expect(profiles.resolve('local').credential).toEqual(profile.credential);
    expect(() => profiles.resolve('missing')).toThrow('AI_PROFILE_MISSING');
  } finally {
    w.close();
  }
});
it('persists only whitelisted metadata, not extra input secrets', () => {
  const w = new Workspace(path.join(mkdtempSync(path.join(tmpdir(), 'ai-extra-')), 'state.sqlite'));
  try {
    const profiles = new AiProfiles(w.db, box);
    profiles.save({ ...profile, accidentalSecret: 'extra-private-value' } as typeof profile);
    expect(JSON.stringify(w.db.prepare('select payload from ai_profiles').get())).not.toContain('extra-private-value');
    expect(JSON.stringify(profiles.list())).not.toContain('extra-private-value');
  } finally {
    w.close();
  }
});
it('changing service origin does not silently reuse the old API credential', () => {
  const w = new Workspace(path.join(mkdtempSync(path.join(tmpdir(), 'ai-origin-')), 'state.sqlite'));
  try {
    const profiles = new AiProfiles(w.db, box);
    profiles.save(profile);
    profiles.save({ ...profile, endpoint: 'http://localhost:12345/v1', credential: undefined });
    expect(profiles.list()[0].hasCredential).toBe(false);
    expect(profiles.resolve(profile.id).credential).toBeUndefined();
  } finally {
    w.close();
  }
});

it('Spark triplet stays encrypted and protocol changes clear incompatible credentials', () => {
  const w = new Workspace(path.join(mkdtempSync(path.join(tmpdir(), 'spark-secret-')), 'state.sqlite'));
  try {
    const profiles = new AiProfiles(w.db, box),
      p = {
        ...profile,
        protocol: 'spark' as const,
        endpoint: 'wss://spark-api.xf-yun.com/v1.1/chat',
        model: 'lite',
        credential: {
          kind: 'spark' as const,
          appId: 'app',
          apiKey: 'fixture-key',
          apiSecret: 'fixture-private-secret',
        },
      };
    profiles.save(p);
    expect(JSON.stringify(profiles.list())).not.toContain('fixture-private-secret');
    expect(JSON.stringify(w.db.prepare('select * from ai_profiles').all())).not.toContain('fixture-private-secret');
    expect(profiles.resolve(p.id).credential).toEqual(p.credential);
    profiles.save({
      ...profile,
      protocol: 'dashscope',
      endpoint: 'https://same.example/api/v1',
      credential: undefined,
    });
    profiles.save({
      ...profile,
      protocol: 'openai-chat',
      endpoint: 'https://same.example/api/v1',
      credential: { kind: 'api-key', apiKey: 'old' },
    });
    profiles.save({
      ...profile,
      protocol: 'anthropic-messages',
      endpoint: 'https://same.example/api/v1',
      credential: undefined,
    });
    expect(profiles.list()[0].hasCredential).toBe(false);
  } finally {
    w.close();
  }
});
it('stores a discovered context window with the profile and rejects implausible ones', () => {
  const w = new Workspace(path.join(mkdtempSync(path.join(tmpdir(), 'ai-window-')), 'state.sqlite'));
  try {
    const profiles = new AiProfiles(w.db, box);
    expect(profiles.save({ ...profile, contextWindowTokens: 131072 }).contextWindowTokens).toBe(131072);
    expect(profiles.resolve('local').contextWindowTokens).toBe(131072);
    expect(() => profiles.save({ ...profile, contextWindowTokens: 10 })).toThrow(/AI_INVALID/);
    expect(profiles.save({ ...profile, contextWindowTokens: undefined }).contextWindowTokens).toBeUndefined();
  } finally {
    w.close();
  }
});
it('discovery for an unsaved draft reuses the saved key only on the same service origin', () => {
  const w = new Workspace(path.join(mkdtempSync(path.join(tmpdir(), 'ai-discover-')), 'state.sqlite'));
  try {
    const profiles = new AiProfiles(w.db, box);
    profiles.save(profile);
    const { credential: _, ...draft } = profile;
    expect(profiles.discoveryProfile({ ...draft, model: '' }, 'local').credential).toEqual(profile.credential);
    expect(profiles.discoveryProfile({ ...draft, model: '' }, 'local').model).toBe('model-discovery');
    expect(
      profiles.discoveryProfile({ ...draft, endpoint: 'http://localhost:9/v1' }, 'local').credential,
    ).toBeUndefined();
    expect(profiles.discoveryProfile({ ...draft, protocol: 'anthropic-messages' }, 'local').credential).toBeUndefined();
    expect(() => profiles.discoveryProfile({ ...draft, endpoint: 'http://remote.example/v1' })).toThrow(/AI_INVALID/);
  } finally {
    w.close();
  }
});
