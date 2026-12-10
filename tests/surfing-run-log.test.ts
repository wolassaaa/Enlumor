import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SurfingRequests, type SurfingRequestPorts } from '../src/main/surfing-requests';
import {
  appendSurfingRun,
  clearSurfingRunLog,
  surfingRunLogInfo,
  classifySurfingFailure,
  loggableParameters,
  type SurfingRunRecord,
} from '../src/main/surfing-run-log';
import { SURFING_PROMPT_VERSION } from '../src/main/surfing-prompts';
import type { SurfingContext } from '../src/shared/surfing-context';

const context = { documentId: 'doc', fingerprint: 'hash', revision: 1 };
const PAPER = 'The secret sauce of this paper is a carefully tuned retriever.';
const QUESTION = 'What is the private question the reader typed?';
const snapshot: SurfingContext = {
  context,
  pageCount: 2,
  passages: [
    { id: 'p0', documentId: 'doc', fingerprint: 'hash', pageIndex: 0, quote: PAPER, quads: [[0, 1, 1, 1, 0, 0, 1, 0]] },
    {
      id: 'p1',
      documentId: 'doc',
      fingerprint: 'hash',
      pageIndex: 1,
      quote: 'Results.',
      quads: [[0, 1, 1, 1, 0, 0, 1, 0]],
    },
  ],
  emptyPages: [],
  characterCount: PAPER.length + 8,
  coverage: 'all-pages-have-text',
};
const ask = (requestId = 'ask-1') => ({
  requestId,
  profileId: 'profile',
  context: { ...context },
  consent: true as const,
  question: QUESTION,
  pageIndex: 0,
});

function setup(
  replies: string[],
  options: { parameters?: Record<string, unknown>; fail?: string; gate?: Promise<void>; sent?: () => void } = {},
) {
  const records: SurfingRunRecord[] = [];
  let call = 0;
  const ports: SurfingRequestPorts = {
    getContext: () => ({ ...context }),
    load: async () => structuredClone(snapshot),
    profile: () => ({
      profile: {
        id: 'profile',
        name: 'test',
        model: 'deepseek-flash',
        protocol: 'openai-chat',
        endpoint: 'https://api.example/v1',
        credential: { kind: 'api-key', apiKey: 'sk-never-in-the-log-123456' },
        maxOutputTokens: 1000,
        timeoutMs: 10000,
        parameters: options.parameters ?? {},
      },
      contextWindowTokens: 64000,
    }),
    measureInputTokens: () => 2000,
    generate: async (_p, _prompt, o) => {
      if (options.fail) throw Error(options.fail);
      options.sent?.();
      await options.gate;
      const reply = replies[Math.min(call, replies.length - 1)];
      call++;
      o.onDelta(reply);
      o.onUsage?.({ inputTokens: 2100 + call, outputTokens: 50, cachedInputTokens: 1024 });
      return reply;
    },
    emit: () => {},
    record: (run) => records.push(run),
  };
  return { records, service: new SurfingRequests(ports) };
}

describe('Surfing run record', () => {
  it('records each step with real usage, timing and what the companion did', async () => {
    const h = setup([
      JSON.stringify({
        actions: [
          { type: 'read_page', pageNumber: 2 },
          { type: 'search', query: '检索器' },
        ],
      }),
      JSON.stringify({ text: 'It uses a retriever.', passageIds: ['p0'] }),
    ]);
    await h.service.ask(ask());
    expect(h.records).toHaveLength(1);
    const run = h.records[0];
    expect(run).toMatchObject({
      version: 1,
      kind: 'ask',
      protocol: 'openai-chat',
      model: 'deepseek-flash',
      contextWindowTokens: 64000,
      outcome: 'answered',
      repaired: false,
      document: { pages: 2, passages: 2, characters: snapshot.characterCount },
      prompt: { version: SURFING_PROMPT_VERSION },
    });
    expect(run.prompt.system).toMatch(/^[0-9a-f]{12}$/);
    expect(run.steps).toHaveLength(2);
    expect(run.steps[0]).toMatchObject({
      measuredInputTokens: 2000,
      reply: 'actions',
      usage: { inputTokens: 2101, outputTokens: 50, cachedInputTokens: 1024 },
      actions: [
        { type: 'read_page', pageNumber: 2 },
        { type: 'search', queryLength: 3, cjk: true, hits: expect.any(Number) },
      ],
    });
    expect(run.steps[1].reply).toBe('final');
    expect(run.steps[0].maxOutputTokens).toBeGreaterThan(0);
    expect(typeof run.durationMs).toBe('number');
  });

  it('never holds the paper, the question, the answer, the search query, the endpoint or the key', async () => {
    const h = setup(
      [
        JSON.stringify({ actions: [{ type: 'search', query: 'tuned retriever' }] }),
        JSON.stringify({ text: 'A carefully tuned retriever answer.', passageIds: ['p0'] }),
      ],
      { parameters: { temperature: 0.2, api_key: 'sk-never-in-the-log-123456', thinking: { type: 'enabled' } } },
    );
    await h.service.ask(ask());
    const line = JSON.stringify(h.records[0]);
    for (const secret of [PAPER, 'secret sauce', QUESTION, 'tuned retriever', 'api.example', 'sk-never', 'answer.'])
      expect(line).not.toContain(secret);
    expect(h.records[0].parameters).toEqual({ temperature: 0.2, thinking: { type: 'enabled' } });
  });

  it('records a correction turn and why, without the rejected reply', async () => {
    const h = setup([
      JSON.stringify({ text: 'cites a made-up place', passageIds: ['invented-id-with-paper-words'] }),
      JSON.stringify({ text: 'fixed', passageIds: ['p0'] }),
    ]);
    await h.service.ask(ask());
    const run = h.records[0];
    expect(run.outcome).toBe('answered');
    expect(run.repaired).toBe(true);
    expect(run.steps[0]).toMatchObject({ failure: 'schema', violation: 'unknown passage id' });
    expect(JSON.stringify(run)).not.toContain('invented-id-with-paper-words');
    expect(JSON.stringify(run)).not.toContain('made-up');
  });

  it('records failures with the specific code, even when the reader sees a generic one', async () => {
    const h = setup([], { fail: 'AI_INSUFFICIENT_BALANCE' });
    await h.service.ask(ask());
    expect(h.records[0]).toMatchObject({ outcome: 'failed', code: 'AI_INSUFFICIENT_BALANCE' });
    const odd = setup([], { fail: 'AI_SOMETHING_NEW' });
    await odd.service.ask(ask());
    expect(odd.records[0]).toMatchObject({ outcome: 'failed', code: 'AI_SOMETHING_NEW' });
  });

  it('records a request the reader cancelled while waiting for the model', async () => {
    let open = () => {},
      sent = () => {};
    const waiting = new Promise<void>((r) => (sent = r));
    const h = setup([JSON.stringify({ text: 'late', passageIds: ['p0'] })], {
      gate: new Promise<void>((r) => (open = r)),
      sent: () => sent(),
    });
    const pending = h.service.ask(ask());
    await waiting;
    h.service.cancel();
    open();
    await pending;
    expect(h.records.map((r) => r.outcome)).toEqual(['cancelled']);
    expect(h.records[0].steps).toHaveLength(1);
  });
});

describe('run log file', () => {
  it('appends one JSON line per run and keeps one previous file when full', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'enlumor-runs-')),
      file = path.join(dir, 'logs', 'surfing-runs.jsonl');
    const run = { version: 1, kind: 'ask' } as unknown as SurfingRunRecord;
    expect(appendSurfingRun(file, run)).toBe(true);
    expect(appendSurfingRun(file, run)).toBe(true);
    expect(readFileSync(file, 'utf8').trim().split('\n')).toHaveLength(2);
    writeFileSync(file, 'x'.repeat(100));
    appendSurfingRun(file, run, 50);
    expect(existsSync(file + '.1')).toBe(true);
    expect(readFileSync(file, 'utf8').trim().split('\n')).toHaveLength(1);
  });
  it('counts records across the log and its rotated copy, and clears both', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'enlumor-runs-')),
      file = path.join(dir, 'logs', 'surfing-runs.jsonl');
    expect(surfingRunLogInfo(file)).toEqual({ records: 0, bytes: 0 });
    const run = { version: 1, kind: 'ask' } as unknown as SurfingRunRecord;
    appendSurfingRun(file, run);
    appendSurfingRun(file, run);
    writeFileSync(file + '.1', '{"a":1}\n\n{"b":2}\n');
    const info = surfingRunLogInfo(file);
    expect(info.records).toBe(4);
    expect(info.bytes).toBeGreaterThan(0);
    clearSurfingRunLog(file);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(file + '.1')).toBe(false);
    expect(surfingRunLogInfo(file)).toEqual({ records: 0, bytes: 0 });
    clearSurfingRunLog(file);
    rmSync(dir, { recursive: true, force: true });
  });
  it('never throws when the folder cannot be written', () => {
    expect(appendSurfingRun(path.join('\0bad', 'x.jsonl'), {} as SurfingRunRecord)).toBe(false);
  });
  it('names why a reply was unusable', () => {
    expect(classifySurfingFailure('')).toBe('empty');
    expect(classifySurfingFailure('```json\n{}\n```')).toBe('fenced');
    expect(classifySurfingFailure('Sure! Here is')).toBe('not-json');
    expect(classifySurfingFailure('{"actions":[]}')).toBe('actions-rejected');
    expect(classifySurfingFailure('{"text":1}')).toBe('schema');
  });
  it('keeps plain parameters and drops anything named like a secret', () => {
    expect(
      loggableParameters({
        temperature: 0.3,
        reasoning_effort: 'high',
        apiKey: 'x',
        Authorization: 'y',
        note: 'sk-abcdefghijk',
      }),
    ).toEqual({ temperature: 0.3, reasoning_effort: 'high' });
  });
});
