import { describe, expect, it } from 'vitest';
import {
  RETRY_ATTEMPTS,
  decideRelease,
  formatDecision,
  parseWaivers,
  runGate,
  type GateResult,
} from '../scripts/release-gates.mjs';

const quiet = { log: () => {} };
const failing = (times: number) => {
  let n = 0;
  return () => {
    if (n++ < times) throw Error('flaky\nstack');
  };
};

describe('release gates', () => {
  it('a must gate gets one try', () => {
    const r = runGate('e2e', 'must', failing(1), quiet);
    expect(r).toMatchObject({ passed: false, attempts: 1, errors: ['flaky'] });
  });
  it('a retry gate passes when any try passes, and says it needed a retry', () => {
    const r = runGate('benchmark-release', 'retry', failing(2), quiet);
    expect(r).toMatchObject({ passed: true, attempts: 3, errors: ['flaky', 'flaky'] });
    expect(decideRelease([r]).unstable).toEqual(['benchmark-release']);
  });
  it('a retry gate that fails every try blocks the release', () => {
    const r = runGate('e2e-timing', 'retry', failing(99), quiet);
    expect(r.attempts).toBe(RETRY_ATTEMPTS);
    expect(decideRelease([r])).toMatchObject({ release: false, blocking: ['e2e-timing'] });
  });
  it('only the owner can let a failed retry gate through, by name, and it is recorded', () => {
    const results: GateResult[] = [
      { name: 'build', kind: 'must', passed: true, attempts: 1, ms: 1, errors: [] },
      { name: 'e2e-timing', kind: 'retry', passed: false, attempts: 3, ms: 1, errors: ['slow'] },
    ];
    const decision = decideRelease(results, parseWaivers('e2e-timing'));
    expect(decision).toMatchObject({ release: true, blocking: [], waived: ['e2e-timing'] });
    expect(formatDecision(decision, results)).toContain('WAIVED by the owner: e2e-timing');
  });
  it('a must gate cannot be waived, and an unknown waiver stops the release before it starts', () => {
    expect(() => parseWaivers('e2e')).toThrow(/Only retry gates/);
    expect(() => parseWaivers('benchmark-releas')).toThrow(/benchmark-releas/);
    expect(parseWaivers(' benchmark-release , ')).toEqual(['benchmark-release']);
    const failedMust: GateResult = { name: 'e2e', kind: 'must', passed: false, attempts: 1, ms: 1, errors: [] };
    expect(decideRelease([failedMust], ['e2e']).release).toBe(false);
  });
});
