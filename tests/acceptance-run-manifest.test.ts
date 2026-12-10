import { describe, expect, it } from 'vitest';
import { buildRunManifest, runRecords, sha256 } from './acceptance/run-manifest';
import type { SurfingRunRecord } from '../src/main/surfing-run-log';

const record = (extra: Partial<SurfingRunRecord> = {}): SurfingRunRecord => ({
  version: 1,
  at: '2026-12-11T05:00:00.000Z',
  kind: 'ask',
  protocol: 'openai-chat',
  model: 'deepseek-v4.1-flash',
  parameters: { reasoning_effort: 'low' },
  contextWindowTokens: 128000,
  vision: false,
  prompt: { version: 'p-1', system: 's-1' },
  document: { pages: 8, passages: 120, characters: 30000 },
  outcome: 'answered',
  repaired: false,
  durationMs: 4000,
  steps: [
    {
      ms: 4000,
      measuredInputTokens: 9000,
      maxOutputTokens: 2048,
      outputCharacters: 600,
      usage: { inputTokens: 9100, outputTokens: 300, cachedInputTokens: 8000 },
    },
  ],
  ...extra,
});

describe('acceptance run manifest (C1)', () => {
  it('keeps only valid records written since the run started', () => {
    const log = [
      JSON.stringify(record({ at: '2026-12-10T23:00:00.000Z' })),
      'not json',
      JSON.stringify({ version: 2, at: '2026-12-11T06:00:00.000Z' }),
      JSON.stringify(record()),
      '',
    ].join('\n');
    expect(runRecords(log, '2026-12-11T04:59:00.000Z')).toHaveLength(1);
  });

  it('ties the score to commit, benchmark, prompt and model, and sums usage', () => {
    const benchmark = { name: 'Lumen', checks: [{ id: 'a' }, { id: 'b' }] };
    const run = buildRunManifest({
      stamp: '2026-12-11T05-00-00',
      commit: { sha: 'abc1234', dirty: false },
      app: '0.2.0-beta.1',
      benchmark: { name: 'Lumen', checks: 2, manifest: benchmark, pdf: Buffer.from('%PDF') },
      model: {
        protocol: 'openai-chat',
        service: 'https://api.deepseek.com',
        model: 'deepseek-v4.1-flash',
        thinking: '',
        vision: false,
      },
      records: [
        record(),
        record({
          outcome: 'failed',
          code: 'AI_TIMEOUT',
          repaired: true,
          durationMs: 1000,
          steps: [{ ms: 1000, measuredInputTokens: 500, maxOutputTokens: 2048, outputCharacters: 0 }],
        }),
      ],
      results: [
        { id: 'a', status: 'pass' },
        { id: 'b', status: 'fail' },
      ],
    });
    expect(run.benchmark).toEqual({
      name: 'Lumen',
      checks: 2,
      manifestSha256: sha256(JSON.stringify(benchmark)),
      pdfSha256: sha256(Buffer.from('%PDF')),
    });
    expect(run.model).toMatchObject({
      thinking: 'default',
      contextWindowTokens: 128000,
      parameters: [{ reasoning_effort: 'low' }],
    });
    expect(run.prompts).toEqual(['p-1']);
    expect(run.requests).toEqual({
      total: 2,
      answered: 1,
      failed: 1,
      cancelled: 0,
      repaired: 1,
      codes: { AI_TIMEOUT: 1 },
      durationMs: 5000,
    });
    expect(run.usage).toEqual({
      steps: 2,
      reportedSteps: 1,
      inputTokens: 9100,
      outputTokens: 300,
      cachedInputTokens: 8000,
      measuredInputTokens: 9500,
    });
    expect(run.score).toEqual({ passed: 1, total: 2, checks: { a: 'pass', b: 'fail' } });
  });

  it('names every prompt version it saw, so a mixed run shows up', () => {
    const run = buildRunManifest({
      stamp: 's',
      commit: { sha: 'x', dirty: true },
      app: 'v',
      benchmark: { name: 'n', checks: 0, manifest: {}, pdf: Buffer.from('') },
      model: { protocol: 'openai-chat', service: '', model: 'm', thinking: 'off', vision: false },
      records: [record(), record({ prompt: { version: 'p-2', system: 's' } })],
      results: [],
    });
    expect(run.prompts).toEqual(['p-1', 'p-2']);
    expect(JSON.stringify(run)).not.toMatch(/apiKey|secret/i);
  });
});
