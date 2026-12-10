import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type { AiProtocol, AiUsage } from '../shared/ai';

/**
 * Local diagnostics: how a Surfing request ran, never what was said. A record holds no paper text, question,
 * answer, search query, model reply, endpoint or key. It stays on this computer (userData/logs/surfing-runs.jsonl).
 */
export type SurfingRunAction =
  | { type: 'view_page'; pageNumber: number; skipped?: 'text-only' | 'limit' }
  | { type: 'read_page'; pageNumber: number; truncated?: boolean }
  | { type: 'search'; queryLength: number; cjk: boolean; hits: number };
/** Why a model reply could not be used, named without keeping the reply. */
export type SurfingRunFailure = 'empty' | 'fenced' | 'not-json' | 'actions-rejected' | 'schema';
export type SurfingRunStep = {
  ms: number;
  /** Our own count before sending; usage is what the service says it charged. */
  measuredInputTokens: number;
  maxOutputTokens: number;
  outputCharacters: number;
  usage?: AiUsage;
  reply?: 'route' | 'actions' | 'final';
  failure?: SurfingRunFailure;
  /** The app's own validation message (it names at most a passage id from the reply). */
  violation?: string;
  actions?: SurfingRunAction[];
};
export type SurfingRunRecord = {
  version: 1;
  at: string;
  kind: 'route' | 'explain' | 'ask';
  protocol: AiProtocol;
  model: string;
  /** Request parameters as sent (thinking level included), minus anything that looks like a secret. */
  parameters: Record<string, unknown>;
  contextWindowTokens: number;
  vision: boolean;
  prompt: { version: string; system: string };
  document: { pages: number; passages: number; characters: number };
  outcome: 'answered' | 'failed' | 'cancelled';
  code?: string;
  /** Whether a correction turn was needed. */
  repaired: boolean;
  durationMs: number;
  steps: SurfingRunStep[];
  /** Filled in by the app when it writes the record. */
  app?: string;
};

export function classifySurfingFailure(raw: string): SurfingRunFailure {
  const text = raw.trim();
  if (!text) return 'empty';
  if (text.startsWith('```')) return 'fenced';
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return 'not-json';
  }
  return value && typeof value === 'object' && 'actions' in value ? 'actions-rejected' : 'schema';
}

const secretKey = /key|secret|password|token$|authorization|bearer|credential|header/i;
/** Parameters worth keeping for diagnosis: plain values and small objects, never anything named like a secret. */
export function loggableParameters(parameters: Record<string, unknown>): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parameters)) {
    if (secretKey.test(k)) continue;
    const json = JSON.stringify(v);
    if (json !== undefined && json.length <= 200 && !/sk-[\w-]{8,}/.test(json)) kept[k] = v;
  }
  return kept;
}

/** One JSON line per request; the previous file is kept once when this one reaches the limit. Never throws. */
export function appendSurfingRun(file: string, record: SurfingRunRecord, limit = 5 * 1024 * 1024): boolean {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    try {
      if (statSync(file).size >= limit) renameSync(file, file + '.1');
    } catch {
      /* no file yet */
    }
    appendFileSync(file, JSON.stringify(record) + '\n');
    return true;
  } catch {
    return false;
  }
}

/** The log and the one older file kept after rotation. */
const runLogFiles = (file: string) => [file, file + '.1'];

/** How much the reader has on disk, for the settings page. Reads the files; they are at most about 10 MB together. */
export function surfingRunLogInfo(file: string): { records: number; bytes: number } {
  let records = 0,
    bytes = 0;
  for (const f of runLogFiles(file)) {
    if (!existsSync(f)) continue;
    const text = readFileSync(f, 'utf8');
    bytes += Buffer.byteLength(text);
    records += text.split('\n').filter((line) => line.trim()).length;
  }
  return { records, bytes };
}

/** Deletes the log and its rotated copy. The next request starts a new file. */
export function clearSurfingRunLog(file: string) {
  for (const f of runLogFiles(file)) rmSync(f, { force: true });
}
