import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decideRelease, flakyTests, formatDecision, runGate } from '../scripts/release-gates.mjs';
const quiet = { log: () => {} };
const src = (f: string) => readFileSync(f, 'utf8');
describe('probe: flaky retry wiring', () => {
  it('release.mjs runs the e2e gate with one retry and a JSON report, and uses flakyTests', () => {
    const s = src('scripts/release.mjs');
    expect(s).toMatch(/--retries['"`]?\s*,\s*['"`]1|--retries[= ]1|retries:\s*1/);
    expect(s).toMatch(/json/i);
    expect(s).toContain('flakyTests');
  });
  it('types declare flakyTests and the flaky field', () => {
    const d = src('scripts/release-gates.d.mts');
    expect(d).toMatch(/flakyTests/);
    expect(d).toMatch(/flaky\??:\s*string\[\]/);
  });
  it('stress: deep nesting, several flaky specs, unexpected and skipped are not flaky', () => {
    const report = { suites: [{ suites: [{ suites: [{ specs: [
      { file: 'x.spec.ts', line: 3, title: 'a', tests: [{ status: 'flaky' }] },
      { file: 'x.spec.ts', line: 9, title: 'b', tests: [{ status: 'unexpected' }] },
      { file: 'y.spec.ts', line: 1, title: 'c', tests: [{ status: 'skipped' }, { status: 'flaky' }] },
    ] }] }] }] };
    expect(flakyTests(report)).toEqual(['x.spec.ts:3 a', 'y.spec.ts:1 c']);
    expect(flakyTests({})).toEqual([]);
    expect(flakyTests(null)).toEqual([]);
  });
  it('stress: a gate with no flaky tests has no flaky field and is not unstable', () => {
    const r = runGate('e2e', 'must', () => ({ flaky: [] }), quiet);
    expect(r).not.toHaveProperty('flaky');
    const plain = runGate('build', 'must', () => {}, quiet);
    expect(plain.passed).toBe(true);
    const decision = decideRelease([r, plain]);
    expect(decision.unstable).toEqual([]);
    expect(formatDecision(decision, [r, plain])).not.toMatch(/flaky in/);
  });
  it('stress: a must gate that throws twice still blocks', () => {
    const r = runGate('e2e', 'must', () => { throw new Error('2 failed'); }, quiet);
    expect(r.passed).toBe(false);
    expect(decideRelease([r]).release).toBe(false);
  });
});
