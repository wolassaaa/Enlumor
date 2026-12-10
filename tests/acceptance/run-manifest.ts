import { createHash } from 'node:crypto';
import type { SurfingRunRecord } from '../../src/main/surfing-run-log';

/**
 * C1: what one acceptance run was, so a score can be tied to code, questions, prompts and model. Written next to
 * report.html as manifest.json. Built from the app's own run log (surfing-runs.jsonl), which never holds paper
 * text, questions, answers, endpoints or keys; this file adds only the service origin the report already shows.
 */
export type RunManifest = {
  version: 1;
  stamp: string;
  commit: { sha: string; dirty: boolean };
  app: string;
  benchmark: { name: string; checks: number; manifestSha256: string; pdfSha256: string };
  model: {
    protocol: string;
    service: string;
    model: string;
    thinking: string;
    vision: boolean;
    contextWindowTokens: number | null;
    /** Distinct request parameters as the app sent them (secrets already removed by the run log). */
    parameters: Record<string, unknown>[];
  };
  /** Distinct SURFING_PROMPT_VERSION values seen in this run; more than one means the run is not comparable. */
  prompts: string[];
  requests: {
    total: number;
    answered: number;
    failed: number;
    cancelled: number;
    repaired: number;
    codes: Record<string, number>;
    durationMs: number;
  };
  usage: {
    steps: number;
    /** Steps the service reported usage for; the rest have only our own input count. */
    reportedSteps: number;
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens: number;
    measuredInputTokens: number;
  };
  score: { passed: number; total: number; checks: Record<string, string> };
};

export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

/** Records from a run log, keeping only those written at or after `since` (the log is shared across runs). */
export function runRecords(log: string, since: string): SurfingRunRecord[] {
  return log
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .flatMap((line) => {
      try {
        const record = JSON.parse(line) as SurfingRunRecord;
        return record?.version === 1 && record.at >= since ? [record] : [];
      } catch {
        return [];
      }
    });
}

export function buildRunManifest(input: {
  stamp: string;
  commit: { sha: string; dirty: boolean };
  app: string;
  benchmark: { name: string; checks: number; manifest: unknown; pdf: Buffer };
  model: { protocol: string; service: string; model: string; thinking: string; vision: boolean };
  records: SurfingRunRecord[];
  results: { id: string; status: string }[];
}): RunManifest {
  const { records } = input,
    steps = records.flatMap((r) => r.steps);
  const distinct = <T>(values: T[]) => [...new Map(values.map((v) => [JSON.stringify(v), v])).values()];
  const count = (outcome: SurfingRunRecord['outcome']) => records.filter((r) => r.outcome === outcome).length;
  const codes: Record<string, number> = {};
  for (const r of records) if (r.code) codes[r.code] = (codes[r.code] ?? 0) + 1;
  const sum = (pick: (s: SurfingRunRecord['steps'][number]) => number | undefined) =>
    steps.reduce((total, s) => total + (pick(s) ?? 0), 0);
  return {
    version: 1,
    stamp: input.stamp,
    commit: input.commit,
    app: input.app,
    benchmark: {
      name: input.benchmark.name,
      checks: input.benchmark.checks,
      manifestSha256: sha256(JSON.stringify(input.benchmark.manifest)),
      pdfSha256: sha256(input.benchmark.pdf),
    },
    model: {
      ...input.model,
      thinking: input.model.thinking || 'default',
      contextWindowTokens: records[0]?.contextWindowTokens ?? null,
      parameters: distinct(records.map((r) => r.parameters)),
    },
    prompts: distinct(records.map((r) => r.prompt.version)),
    requests: {
      total: records.length,
      answered: count('answered'),
      failed: count('failed'),
      cancelled: count('cancelled'),
      repaired: records.filter((r) => r.repaired).length,
      codes,
      durationMs: records.reduce((total, r) => total + r.durationMs, 0),
    },
    usage: {
      steps: steps.length,
      reportedSteps: steps.filter((s) => s.usage).length,
      inputTokens: sum((s) => s.usage?.inputTokens),
      outputTokens: sum((s) => s.usage?.outputTokens),
      cachedInputTokens: sum((s) => s.usage?.cachedInputTokens),
      measuredInputTokens: sum((s) => s.measuredInputTokens),
    },
    score: {
      passed: input.results.filter((r) => r.status === 'pass').length,
      total: input.results.length,
      checks: Object.fromEntries(input.results.map((r) => [r.id, r.status])),
    },
  };
}
