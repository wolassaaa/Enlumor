import { it, expect } from 'vitest';
import { buildAiRequest, generateText, listAiModels } from '../src/main/ai-client';
import type { AiProfileInput } from '../src/shared/ai';
const profile: AiProfileInput = {
  id: 'native',
  name: 'DashScope',
  protocol: 'dashscope',
  endpoint: 'http://127.0.0.1:9000',
  model: 'qwen-test',
  parameters: {},
  maxOutputTokens: 100,
  timeoutMs: 1000,
};
const prompt = { system: 'system', user: '中文原文' };
const output = (content: string, finish_reason: any = null) => ({
  output: { choices: [{ message: { role: 'assistant', content }, finish_reason }] },
  usage: { output_tokens: 1 },
  request_id: 'fixture',
});
const mock = (body: any) => async () =>
  new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
const stream = (frames: any[]) => {
  const bytes = new TextEncoder().encode(frames.map((f) => 'data: ' + JSON.stringify(f) + '\r\n\r\n').join(''));
  return async () =>
    new Response(
      new ReadableStream({
        start(c) {
          for (const b of bytes) c.enqueue(Uint8Array.of(b));
          c.close();
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } },
    );
};
it('builds native endpoint/input/controlled parameters and SSE header without OpenAI stream field', () => {
  const req = buildAiRequest({ ...profile, credential: { kind: 'api-key', apiKey: 'fixture-key' } }, prompt);
  expect(req.url).toBe(profile.endpoint + '/api/v1/services/aigc/text-generation/generation');
  expect(req.headers['X-DashScope-SSE']).toBe('enable');
  expect(req.headers.Authorization).toBe('Bearer fixture-key');
  expect(req.body).toEqual({
    model: 'qwen-test',
    input: {
      messages: [
        { role: 'system', content: 'system' },
        { role: 'user', content: '中文原文' },
      ],
    },
    parameters: { max_tokens: 100, result_format: 'message', incremental_output: true },
  });
  expect(buildAiRequest({ ...profile, endpoint: req.url }, prompt).url).toBe(req.url);
});
it('ordinary native JSON emits text and no streaming header', async () => {
  expect(buildAiRequest(profile, prompt, false).headers['X-DashScope-SSE']).toBeUndefined();
  expect(await generateText(profile, prompt, { stream: false, fetch: mock(output('中文答案', 'stop')) as any })).toBe(
    '中文答案',
  );
});
it('decodes byte-split UTF8 incremental frames including terminal text', async () => {
  const deltas: string[] = [];
  expect(
    await generateText(profile, prompt, {
      fetch: stream([output('你'), output('好', 'stop')]) as any,
      onDelta: (t) => deltas.push(t),
    }),
  ).toBe('你好');
  expect(deltas).toEqual(['你', '好']);
});
it('explicit cumulative mode emits only appended suffix, rejects revised prefixes', async () => {
  const p = { ...profile, parameters: { incremental_output: false } };
  expect(await generateText(p, prompt, { fetch: stream([output('你'), output('你好', 'stop')]) as any })).toBe('你好');
  await expect(
    generateText(p, prompt, { fetch: stream([output('old'), output('new', 'stop')]) as any }),
  ).rejects.toThrow('AI_INVALID_RESPONSE');
});
it('rejects vendor error body, length-limit finish and missing terminal, never leaks body', async () => {
  for (const body of [{ code: 'InvalidApiKey', message: 'SECRET KEY' }, output('partial', 'length')])
    await expect(generateText(profile, prompt, { stream: false, fetch: mock(body) as any })).rejects.toThrow(
      /^AI_(REMOTE_ERROR|INCOMPLETE)$/,
    );
  await expect(generateText(profile, prompt, { fetch: stream([output('partial')]) as any })).rejects.toThrow(
    'AI_INCOMPLETE',
  );
});
it('does not issue invented native model discovery endpoint; rejects request overrides', async () => {
  await expect(listAiModels(profile)).rejects.toThrow('AI_MODEL_DISCOVERY_UNSUPPORTED');
  for (const parameters of [
    { input: {} },
    { max_tokens: 99 },
    { result_format: 'text' },
    { incremental_output: 'true' },
  ])
    expect(() => buildAiRequest({ ...profile, parameters }, prompt)).toThrow('AI_INVALID_CONFIG');
});
import { createServer } from 'node:http';
it('native HTTP timeout and cancellation stop streaming without leaking server text', async () => {
  const s = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(':waiting\n\n');
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  try {
    const p = { ...profile, endpoint: 'http://127.0.0.1:' + (s.address() as any).port, timeoutMs: 100 };
    await expect(generateText(p, prompt)).rejects.toThrow('AI_TIMEOUT');
    const controller = new AbortController(),
      job = generateText({ ...p, timeoutMs: 1000 }, prompt, { signal: controller.signal });
    setTimeout(() => controller.abort(), 20);
    await expect(job).rejects.toThrow('AI_CANCELLED');
  } finally {
    s.closeAllConnections();
    await new Promise<void>((r) => s.close(() => r()));
  }
});
it.each([true, false])('accepts official SSE string null sentinel in incremental mode=%s', async (incremental) => {
  const p = { ...profile, parameters: { incremental_output: incremental } };
  expect(
    await generateText(p, prompt, {
      fetch: stream([output('你', 'null'), output(incremental ? '好' : '你好', 'stop')]) as any,
    }),
  ).toBe('你好');
});
