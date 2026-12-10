import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { SurfingRequests, type SurfingRequestPorts } from '../src/main/surfing-requests';
const context = { documentId: 'doc', fingerprint: 'hash', revision: 1 };
function setup(error: string) {
  const events: any[] = [];
  const ports: SurfingRequestPorts = {
    getContext: () => ({ ...context }),
    load: async () => ({ context, pageCount: 1, passages: [{ id: 'p0', documentId: 'doc', fingerprint: 'hash', pageIndex: 0, quote: 'q', quads: [[0, 1, 1, 1, 0, 0, 1, 0]] }], emptyPages: [], characterCount: 1, coverage: 'all-pages-have-text' }) as any,
    profile: () => ({ profile: { id: 'profile', name: 't', model: 'm', protocol: 'openai-chat', endpoint: 'http://localhost/v1', maxOutputTokens: 1000, timeoutMs: 10000, parameters: {} }, contextWindowTokens: 5000 }) as any,
    measureInputTokens: () => 100,
    generate: async () => { throw Error(error); },
    emit: (e) => events.push(e),
  };
  return { events, service: new SurfingRequests(ports) };
}
it.each(['AI_INSUFFICIENT_BALANCE', 'AI_HTTP_429', 'AI_HTTP_401'])('probe: Surfing passes %s through to the reader', async (code) => {
  const h = setup(code);
  await h.service.start({ requestId: 'r', profileId: 'profile', context: { ...context }, consent: true });
  expect(h.events).toEqual([{ requestId: 'r', type: 'error', code }]);
});
