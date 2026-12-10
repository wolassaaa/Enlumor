import { describe, expect, it } from 'vitest';
import { buildScorecard, scorecardMarkdown } from '../scripts/acceptance/scorecard.mjs';

const run = (commit: string, thinking: string, checks: Record<string, string>, extra: object = {}) =>
  JSON.stringify({
    stamp: 's',
    benchmark: 'lumen',
    model: 'deepseek-chat',
    commit,
    dirty: false,
    thinking,
    checks,
    ...extra,
  });
const all = (q: string) => ({ connect: 'pass', prepare: 'pass', method: q, route: 'pass' });

describe('C2 scorecard', () => {
  it('groups one commit by benchmark and thinking, and counts questions without the setup steps', () => {
    const history = [
      run('old', '', all('pass')),
      run('abc123', '', all('pass')),
      run('abc123', '', all('fail')),
      run('abc123', '', all('pass')),
      run('abc123', 'off', all('pass')),
      'not json',
    ].join('\n');
    const card = buildScorecard(history);
    expect(card.commit).toBe('abc123');
    expect(card.runs).toBe(4);
    const def = card.rows.find((r) => r.thinking === 'default')!;
    expect(def).toMatchObject({ runs: 3, questionTotal: 2, allPassedEveryRun: 1 });
    expect(def.questionPassRate).toBeCloseTo(5 / 6);
    expect(def.checks.find((c) => c.id === 'method')).toMatchObject({ passed: 2, runs: 3 });
    expect(card.rows.find((r) => r.thinking === 'off')).toMatchObject({
      runs: 1,
      allPassedEveryRun: 2,
    });
    const md = scorecardMarkdown(card);
    expect(md).toContain('| lumen | default | 3 | 2 | 1/2 | 83% | deepseek-chat |');
    expect(md).toContain('| method | 2/3 |');
  });

  it('counts the questions a run never reached as failures', () => {
    const card = buildScorecard([run('c', '', all('pass')), run('c', '', { connect: 'fail' })].join('\n'));
    expect(card.rows[0]).toMatchObject({ questionTotal: 2, allPassedEveryRun: 0, questionPassRate: 0.5 });
  });

  it('picks a commit by prefix and refuses runs with uncommitted changes unless allowed', () => {
    const history = [run('aaa111', '', all('pass')), run('bbb222', '', all('pass'), { dirty: true })].join('\n');
    expect(buildScorecard(history, { commit: 'aaa' }).commit).toBe('aaa111');
    expect(() => buildScorecard(history)).toThrow('SCORECARD_DIRTY');
    expect(buildScorecard(history, { allowDirty: true }).dirty).toBe(1);
    expect(() => buildScorecard(history, { commit: 'zzz' })).toThrow('SCORECARD_NO_COMMIT');
    expect(() => buildScorecard('')).toThrow('SCORECARD_NO_RUNS');
  });
});
