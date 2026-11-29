import { describe, it, expect } from 'vitest';
import { SurfingRuntime, type SurfingRuntimePorts } from '../src/main/surfing-runtime';
const fingerprint = 'a'.repeat(64);
function setup() {
  const events: any[] = [],
    network: any[] = [];
  const ports: SurfingRuntimePorts = {
    verified: (id) => ({ id, path: 'HOST_PATH', fingerprint, pageCount: 1 }),
    extract: async () => ({
      fingerprint,
      pageCount: 1,
      pages: [
        {
          pageIndex: 0,
          passages: [{ id: 'surf-0-0-0', quote: 'Paper source', quads: [[0, 10, 20, 10, 0, 0, 20, 0]] }],
        },
      ],
    }),
    profile: (id) => ({
      id,
      name: 'fixture',
      protocol: 'openai-chat',
      endpoint: 'http://localhost/v1',
      model: 'gpt-4o-mini',
      maxOutputTokens: 100,
      timeoutMs: 1000,
      parameters: {},
    }),
    measureInputTokens: () => 200,
    generate: async (_p, prompt) => {
      network.push(prompt);
      return JSON.stringify({ stops: [{ title: 'Problem', reason: 'Start here', passageIds: ['surf-0-0-0'] }] });
    },
    emit: (e) => events.push(e),
  };
  return { ports, network, events, runtime: new SurfingRuntime(ports) };
}
describe('Surfing application runtime', () => {
  it('prepares a host-verified local snapshot without any model request', async () => {
    const h = setup();
    const s = await h.runtime.prepare('doc');
    expect(s.context.documentId).toBe('doc');
    expect(s.passages[0].id).toBe('surf-0-0-0');
    expect(h.network).toEqual([]);
    expect(JSON.stringify(s)).not.toContain('HOST_PATH');
  });
  it('requires preparation and explicit known context capacity before generation', async () => {
    const h = setup();
    const s = await h.runtime.prepare('doc');
    await expect(
      h.runtime.route({
        request: { requestId: 'r', profileId: 'local', context: s.context, consent: true },
        contextWindowTokens: 0,
      }),
    ).rejects.toThrow('SURFING_CAPACITY_UNKNOWN');
    expect(h.network).toEqual([]);
  });
  it('routes only an explicitly confirmed prepared document', async () => {
    const h = setup();
    const s = await h.runtime.prepare('doc');
    await h.runtime.route({
      request: { requestId: 'r', profileId: 'local', context: s.context, consent: true },
      contextWindowTokens: 10000,
    });
    expect(h.network).toHaveLength(1);
    expect(h.events[0].type).toBe('route');
  });
  it('invalidates old context on document change', async () => {
    const h = setup();
    const a = await h.runtime.prepare('first');
    await h.runtime.prepare('second');
    await expect(
      h.runtime.route({
        request: { requestId: 'r', profileId: 'local', context: a.context, consent: true },
        contextWindowTokens: 10000,
      }),
    ).rejects.toThrow('SURFING_STALE');
    expect(h.network).toEqual([]);
  });
  it('old panel cleanup cannot cancel a newly prepared document', async () => {
    const h = setup();
    const a = await h.runtime.prepare('first');
    const b = await h.runtime.prepare('second');
    h.runtime.deactivate(a.context);
    expect(h.runtime.getContext()).toEqual(b.context);
  });
  it('window blur pauses model work but lets local preparation finish', async () => {
    const h = setup();
    let release = () => {};
    const original = h.ports.extract;
    h.ports.extract = async (request, signal) => {
      await new Promise<void>((r) => (release = r));
      return original(request, signal);
    };
    const pending = h.runtime.prepare('doc');
    await Promise.resolve();
    h.runtime.cancel();
    release();
    const s = await pending;
    expect(s.passages).toHaveLength(1);
    expect(h.runtime.getContext()).toEqual(s.context);
  });
  it('does not allow renderer paths or extra wrapper fields', async () => {
    const h = setup();
    const s = await h.runtime.prepare('doc');
    await expect(
      h.runtime.route({
        request: { requestId: 'r', profileId: 'local', context: s.context, consent: true },
        contextWindowTokens: 10000,
        source: 'private',
      } as any),
    ).rejects.toThrow('SURFING_INVALID_REQUEST');
    expect(h.network).toEqual([]);
  });
});

it('reports stale preparation to the caller instead of leaving UI waiting for an event', async () => {
  const h = setup();
  const s = await h.runtime.prepare('doc');
  h.runtime.invalidate();
  await expect(
    h.runtime.route({
      request: { requestId: 'r', profileId: 'local', context: s.context, consent: true },
      contextWindowTokens: 10000,
    }),
  ).rejects.toThrow('SURFING_STALE');
  expect(h.network).toEqual([]);
});

function persistence(h: ReturnType<typeof setup>) {
  let stored: any = null;
  const p = h.ports.profile('local');
  h.ports.profileView = () => ({ ...p });
  h.ports.sessions = {
    get: () => (stored ? structuredClone(stored) : null),
    save: (s) => {
      stored = structuredClone(s);
    },
  };
  return {
    get: () => stored,
    set: (s: any) => {
      stored = structuredClone(s);
    },
  };
}
async function generated() {
  const h = setup(),
    disk = persistence(h),
    snapshot = await h.runtime.prepare('doc');
  await h.runtime.route({
    request: { requestId: 'r', profileId: 'local', context: snapshot.context, consent: true },
    contextWindowTokens: 10000,
  });
  return { h, disk, snapshot, routeRevision: h.events[0].routeRevision };
}
it('saves only authoritative generated results, not renderer model text', async () => {
  const { h, disk, snapshot, routeRevision } = await generated();
  h.runtime.saveProgress({ context: snapshot.context, routeRevision, selected: 0 });
  expect(disk.get()).toMatchObject({
    documentId: 'doc',
    selected: 0,
    status: 'paused',
    route: { stops: [{ title: 'Problem' }] },
    answers: {},
  });
  expect(() =>
    h.runtime.saveProgress({
      context: snapshot.context,
      routeRevision,
      selected: 0,
      answers: { injected: 'text' },
    } as any),
  ).toThrow('SURFING_INVALID_REQUEST');
});
it('restores route to backend in paused form without network, keys or navigation', async () => {
  const { h, disk, snapshot, routeRevision } = await generated();
  h.runtime.saveProgress({ context: snapshot.context, routeRevision, selected: 0 });
  const saved = disk.get();
  const next = setup();
  const nextDisk = persistence(next);
  nextDisk.set(saved);
  next.ports.profile = () => {
    throw Error('must not decrypt credentials');
  };
  const prepared = await next.runtime.prepare('doc');
  const restored = next.runtime.getSavedProgress(prepared.context);
  expect(restored!.session.selected).toBe(0);
  expect(restored!.session.status).toBe('paused');
  expect(next.network).toEqual([]);
  expect(next.events).toEqual([]);
});
it('restored backend route supports explicit explanation without regenerating a route', async () => {
  const { h, disk, snapshot, routeRevision } = await generated();
  h.runtime.saveProgress({ context: snapshot.context, routeRevision, selected: 0 });
  const next = setup();
  persistence(next).set(disk.get());
  const prepared = await next.runtime.prepare('doc');
  next.runtime.getSavedProgress(prepared.context);
  next.ports.generate = async () => JSON.stringify({ text: 'Restored explanation', passageIds: ['surf-0-0-0'] });
  await next.runtime.explain({
    request: { requestId: 'e', profileId: 'local', context: prepared.context, consent: true, stopIndex: 0 },
    contextWindowTokens: 10000,
  });
  expect(next.events.at(-1)).toMatchObject({ type: 'explanation', explanation: { text: 'Restored explanation' } });
});
it('rejects stale selection saves after a replacement route commits', async () => {
  const { h, disk, snapshot, routeRevision } = await generated();
  await h.runtime.route({
    request: { requestId: 'new', profileId: 'local', context: snapshot.context, consent: true },
    contextWindowTokens: 10000,
  });
  expect(() => h.runtime.saveProgress({ context: snapshot.context, routeRevision, selected: 0 })).toThrow(
    'SURFING_STALE',
  );
  expect(disk.get()).toBe(null);
});
it('does not claim a save succeeded when storage fails', async () => {
  const { h, snapshot, routeRevision } = await generated();
  h.ports.sessions!.save = () => {
    throw Error('SQLITE_FULL');
  };
  expect(() => h.runtime.saveProgress({ context: snapshot.context, routeRevision, selected: 0 })).toThrow(
    'SQLITE_FULL',
  );
});
it('rejects changed model metadata on restore without overwriting saved data', async () => {
  const { h, disk, snapshot, routeRevision } = await generated();
  h.runtime.saveProgress({ context: snapshot.context, routeRevision, selected: 0 });
  const next = setup();
  const d = persistence(next);
  d.set(disk.get());
  const before = d.get();
  const view = next.ports.profileView!('local')!;
  next.ports.profileView = () => ({ ...view, model: 'changed' });
  const prepared = await next.runtime.prepare('doc');
  expect(() => next.runtime.getSavedProgress(prepared.context)).toThrow('SURFING_PROFILE_CHANGED');
  expect(d.get()).toEqual(before);
  expect(next.network).toEqual([]);
});
it('revalidates every stored evidence id against the freshly extracted paper', async () => {
  const { h, disk, snapshot, routeRevision } = await generated();
  h.runtime.saveProgress({ context: snapshot.context, routeRevision, selected: 0 });
  const bad = disk.get();
  bad.route.stops[0].passageIds = ['nonexistent'];
  const next = setup();
  persistence(next).set(bad);
  const prepared = await next.runtime.prepare('doc');
  expect(() => next.runtime.getSavedProgress(prepared.context)).toThrow('SURFING_INVALID_SESSION');
});

it('a newly consented different profile starts its own conversation, without inheriting the old source profile', async () => {
  const h = setup();
  h.ports.profileView = (id) => h.ports.profile(id);
  const s = await h.runtime.prepare('doc');
  h.ports.generate = async () => JSON.stringify({ text: 'reply', passageIds: ['surf-0-0-0'] });
  const q = (id: string) => ({
    request: {
      requestId: 'q',
      profileId: id,
      context: s.context,
      consent: true as const,
      question: '摘要',
      pageIndex: 0,
    },
    contextWindowTokens: 10000,
  });
  await h.runtime.ask(q('first'));
  await expect(h.runtime.ask(q('second'))).resolves.toBeUndefined();
  expect(h.events.filter((e) => e.type === 'answer')).toHaveLength(2);
});
it('edited configuration of the same profile is rejected until a fresh preparation', async () => {
  const h = setup();
  h.ports.profileView = (id) => h.ports.profile(id);
  const s = await h.runtime.prepare('doc');
  h.ports.generate = async () => JSON.stringify({ text: 'reply', passageIds: ['surf-0-0-0'] });
  const q = {
    request: {
      requestId: 'q',
      profileId: 'first',
      context: s.context,
      consent: true as const,
      question: '摘要',
      pageIndex: 0,
    },
    contextWindowTokens: 10000,
  };
  await h.runtime.ask(q);
  h.ports.profileView = (id) => ({ ...h.ports.profile(id), model: 'changed' });
  await expect(h.runtime.ask(q)).rejects.toThrow('SURFING_PROFILE_CHANGED');
});

import { thinkingOptions, withThinking } from '../src/shared/ai-thinking';
import { validateAiProfile } from '../src/main/ai-config';
it('offers each model its own thinking levels, only where the service is known to accept them', () => {
  const deepseek = {
    protocol: 'openai-chat' as const,
    endpoint: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
  };
  expect(thinkingOptions(deepseek)?.choices.map((c) => c.label)).toEqual(['不思考', 'low', 'high（默认）', 'max']);
  expect(thinkingOptions({ ...deepseek, endpoint: 'https://relay.example/v1' })).toBe(null);
  expect(thinkingOptions({ protocol: 'openai-chat', endpoint: 'https://api.openai.com/v1', model: 'gpt-4o' })).toBe(
    null,
  );
  expect(
    thinkingOptions({ protocol: 'openai-chat', endpoint: 'https://api.openai.com/v1', model: 'o3-mini' })?.defaultId,
  ).toBe('medium');
  const profile = {
    id: 'p',
    name: 'n',
    protocol: 'openai-chat' as const,
    endpoint: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
    maxOutputTokens: 100,
    timeoutMs: 1000,
    credential: { kind: 'api-key' as const, apiKey: 'k' },
  };
  for (const parameters of [{ thinking: { type: 'disabled' } }, { reasoning_effort: 'max' }])
    expect(() => validateAiProfile({ ...profile, parameters })).not.toThrow();
  for (const parameters of [
    { thinking: { type: 'off' } },
    { thinking: { type: 'disabled', budget: 1 } },
    { thinking: 'disabled' },
  ])
    expect(() => validateAiProfile({ ...profile, parameters } as any)).toThrow('AI_INVALID_CONFIG');
});
it('a chosen thinking level reaches the request but not the profile signature; unknown levels are refused', async () => {
  const h = setup();
  const sent: any[] = [];
  h.ports.profile = (id) => ({
    id,
    name: 'DeepSeek',
    protocol: 'openai-chat',
    endpoint: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
    maxOutputTokens: 100,
    timeoutMs: 1000,
    parameters: {},
  });
  h.ports.generate = async (p) => {
    sent.push(p.parameters);
    return JSON.stringify({ stops: [{ title: '问题', reason: '从这里开始', passageIds: ['surf-0-0-0'] }] });
  };
  const s = await h.runtime.prepare('doc');
  const request = (id: string) => ({ requestId: id, profileId: 'ds', context: s.context, consent: true as const });
  await h.runtime.route({ request: request('a'), contextWindowTokens: 10000, thinking: 'off' });
  await h.runtime.route({ request: request('b'), contextWindowTokens: 10000 });
  expect(sent).toEqual([{ thinking: { type: 'disabled' } }, {}]);
  await expect(
    h.runtime.route({ request: request('c'), contextWindowTokens: 10000, thinking: 'ultra' }),
  ).rejects.toThrow('SURFING_INVALID_REQUEST');
});
it('a chosen thinking level replaces thinking controls set by hand in the profile instead of being combined with them', () => {
  const profile = {
    protocol: 'openai-chat' as const,
    endpoint: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
    parameters: { thinking: { type: 'disabled' }, temperature: 0.3 },
  };
  expect(withThinking(profile, 'max')).toEqual({ temperature: 0.3, reasoning_effort: 'max' });
  expect(withThinking(profile, 'high')).toEqual({ temperature: 0.3 });
  expect(withThinking(profile)).toEqual(profile.parameters);
});
