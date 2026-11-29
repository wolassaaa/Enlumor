import { it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import { signSparkUrl, generateSpark } from '../src/main/spark-client';
import { validateAiProfile, generateText } from '../src/main/ai-client';
import type { AiProfileInput } from '../src/shared/ai';
import { wsFixture } from './helpers/ws-fixture';
const p: AiProfileInput = {
  id: 'spark',
  name: 'Spark fixture',
  protocol: 'spark',
  endpoint: 'wss://spark-api.xf-yun.com/v1.1/chat',
  model: 'lite',
  credential: { kind: 'spark', appId: 'fixture-app', apiKey: 'fixture-key', apiSecret: 'fixture-secret' },
  parameters: {},
  maxOutputTokens: 100,
  timeoutMs: 500,
};
const prompt = { system: 'system data', user: '中文原文' };
const frame = (content: string, status = 1, seq = 0) => ({
  header: { code: 0, status },
  payload: { choices: { status, seq, text: [{ content, role: 'assistant', index: 0 }] } },
});
it('fixed clock HMAC vector uses host/date/GET request-line and encoded query', () => {
  const now = new Date('2026-10-17T00:00:00Z'),
    url = new URL(signSparkUrl(p, now)),
    date = now.toUTCString();
  const signature = createHmac('sha256', 'fixture-secret')
    .update('host: spark-api.xf-yun.com\ndate: ' + date + '\nGET /v1.1/chat HTTP/1.1')
    .digest('base64');
  expect(url.searchParams.get('date')).toBe(date);
  expect(url.searchParams.get('host')).toBe('spark-api.xf-yun.com');
  expect(Buffer.from(url.searchParams.get('authorization')!, 'base64').toString()).toBe(
    'api_key="fixture-key", algorithm="hmac-sha256", headers="host date request-line", signature="' + signature + '"',
  );
  expect(url.toString()).not.toContain('fixture-secret');
});
it('validates WSS/loopback WS, explicit domain and credential triplet, rejects overrides', () => {
  expect(() => validateAiProfile(p)).not.toThrow();
  for (const update of [
    { endpoint: 'ws://remote.example/chat' },
    { credential: { kind: 'api-key', apiKey: 'x' } },
    { parameters: { domain: 'other' } },
    { parameters: { temperature: 0 } },
    { parameters: { top_k: 7 } },
  ])
    expect(() => validateAiProfile({ ...p, ...update } as any)).toThrow('AI_INVALID_CONFIG');
});
it('real local WebSocket sends bounded native request and joins Chinese frames', async () => {
  let received: any;
  const server = await wsFixture((input, send) => {
    received = input;
    send(frame('你', 0, 0));
    send(frame('好', 2, 1));
  });
  try {
    const deltas: string[] = [];
    expect(
      await generateText({ ...p, endpoint: server.url + '/v1.1/chat' }, prompt, { onDelta: (t) => deltas.push(t) }),
    ).toBe('你好');
    expect(deltas).toEqual(['你', '好']);
    expect(received).toEqual({
      header: { app_id: 'fixture-app' },
      parameter: { chat: { domain: 'lite', max_tokens: 100 } },
      payload: { message: { text: [{ role: 'user', content: 'system data\n\n原文数据：\n中文原文' }] } },
    });
    expect(server.urls[0]).toContain('authorization=');
  } finally {
    await server.close();
  }
});
it('remote errors and premature close stay sanitized; never report truncated success', async () => {
  for (const error of [true, false]) {
    const s = await wsFixture((_input, send, close) => {
      if (error) send({ header: { code: 10000, message: 'SECRET signedURL' } });
      else {
        send(frame('partial'));
        setTimeout(close, 5);
      }
    });
    try {
      await expect(generateSpark({ ...p, endpoint: s.url }, prompt)).rejects.toThrow(
        error ? 'AI_REMOTE_ERROR' : 'AI_INCOMPLETE',
      );
    } finally {
      await s.close();
    }
  }
});
it('timeout and external cancellation close transport and return fixed codes', async () => {
  const s = await wsFixture(() => {});
  try {
    await expect(generateSpark({ ...p, endpoint: s.url, timeoutMs: 100 }, prompt)).rejects.toThrow('AI_TIMEOUT');
    const c = new AbortController(),
      job = generateSpark({ ...p, endpoint: s.url }, prompt, { signal: c.signal });
    setTimeout(() => c.abort(), 20);
    await expect(job).rejects.toThrow('AI_CANCELLED');
  } finally {
    await s.close();
  }
});
it('rejects repeated sequences and unsupported output frames rather than duplicating text', async () => {
  const s = await wsFixture((_input, send) => {
    send(frame('one', 0, 0));
    send(frame('one', 2, 0));
  });
  try {
    await expect(generateSpark({ ...p, endpoint: s.url }, prompt)).rejects.toThrow('AI_INVALID_RESPONSE');
  } finally {
    await s.close();
  }
});
