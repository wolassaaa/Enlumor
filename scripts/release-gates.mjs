// Release gates (milestone D1).
//
// A "must" gate checks behaviour: build, unit tests, functional end-to-end tests, the package. It gets one try and
// stops the release at its first failure. Inside the end-to-end gate a failed test is run once more: one that then
// passes is recorded as flaky (UNSTABLE in the record), one that fails twice blocks the release.
// A "retry" gate measures something that depends on timing: performance budgets and long waits. It gets up to
// RETRY_ATTEMPTS tries and passes if any try passes. If every try fails it still blocks the release, unless the owner
// waives it by name (ENLUMOR_RELEASE_WAIVE=name,name). A waiver is written into the release record, never silent.

export const RETRY_ATTEMPTS = 3;
export const RETRY_GATES = ['e2e-timing', 'benchmark-release', 'benchmark-scanned'];

const firstLine = (error) =>
  String(error instanceof Error ? error.message : error)
    .split('\n')[0]
    .slice(0, 300);

/** Runs one gate. `fn` throws on failure; it is called with the attempt number, starting at 1, and may return
 * { flaky: [names] } for tests that passed only on a retry inside the gate. */
export function runGate(name, kind, fn, { attempts = kind === 'retry' ? RETRY_ATTEMPTS : 1, log = console.log } = {}) {
  const started = Date.now(),
    errors = [];
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const flaky = fn(attempt)?.flaky ?? [];
      return {
        name,
        kind,
        passed: true,
        attempts: attempt,
        ms: Date.now() - started,
        errors,
        ...(flaky.length ? { flaky } : {}),
      };
    } catch (error) {
      errors.push(firstLine(error));
      log(`GATE ${name}: attempt ${attempt}/${attempts} failed`);
    }
  }
  return { name, kind, passed: false, attempts, ms: Date.now() - started, errors };
}

/** Names from ENLUMOR_RELEASE_WAIVE. Only retry gates can be waived; anything else is a mistake and stops the release. */
export function parseWaivers(value = '') {
  const names = value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const wrong = names.filter((n) => !RETRY_GATES.includes(n));
  if (wrong.length) throw Error(`Only retry gates can be waived (${RETRY_GATES.join(', ')}); not: ${wrong.join(', ')}`);
  return names;
}

/** Whether the results allow a release, and why not. */
export function decideRelease(results, waived = []) {
  const failed = results.filter((r) => !r.passed);
  const blocking = failed.filter((r) => r.kind === 'must' || !waived.includes(r.name)).map((r) => r.name);
  return {
    release: blocking.length === 0,
    blocking,
    waived: failed.filter((r) => r.kind === 'retry' && waived.includes(r.name)).map((r) => r.name),
    // Passed, but not on the first try: worth a look even when the release goes out.
    unstable: results
      .filter((r) => r.passed && (r.attempts > 1 || r.flaky?.length))
      .map((r) => (r.flaky?.length ? `${r.name} (${r.flaky.length} flaky)` : r.name)),
  };
}

export function formatDecision(decision, results) {
  const lines = results.map(
    (r) =>
      `${r.passed ? 'PASS' : 'FAIL'} ${r.kind.padEnd(5)} ${r.name} (${r.attempts} ${r.attempts === 1 ? 'try' : 'tries'}, ${Math.round(r.ms / 1000)} s)` +
      (r.passed ? '' : ': ' + (r.errors.at(-1) ?? '')),
  );
  if (decision.waived.length) lines.push(`WAIVED by the owner: ${decision.waived.join(', ')}`);
  if (decision.unstable.length) lines.push(`UNSTABLE (passed on a retry): ${decision.unstable.join(', ')}`);
  for (const r of results) for (const t of r.flaky ?? []) lines.push(`  flaky in ${r.name}: ${t}`);
  lines.push(decision.release ? 'RELEASE: allowed' : `RELEASE: blocked by ${decision.blocking.join(', ')}`);
  return lines.join('\n');
}

/** Tests that failed and then passed on Playwright's retry, from its JSON report. */
export function flakyTests(report) {
  const found = [];
  const walk = (suite) => {
    for (const spec of suite.specs ?? [])
      if ((spec.tests ?? []).some((t) => t.status === 'flaky')) found.push(`${spec.file}:${spec.line} ${spec.title}`);
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report?.suites ?? []) walk(suite);
  return found;
}
