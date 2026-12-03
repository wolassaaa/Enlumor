import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, copyFileSync, cpSync, existsSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { assertPerformance } from './performance-gate.mjs';
import { decideRelease, flakyTests, formatDecision, parseWaivers, runGate } from './release-gates.mjs';
const root = path.resolve('.');
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const npmCli = process.env.npm_execpath;
if (!npmCli) throw Error('Run npm run release:verified');
// Checked before anything runs, so a typo does not cost a full release run.
const waived = parseWaivers(process.env.ENLUMOR_RELEASE_WAIVE);
const stage = path.join(root, '.cache', `release-${version}-${Date.now()}`);
mkdirSync(stage, { recursive: true });
const evidence = process.env.ENLUMOR_EVIDENCE_DIR || `evidence/releases/${version}`;
mkdirSync(evidence, { recursive: true });
const run = (file, args, env = {}) =>
  execFileSync(file, args, { cwd: root, stdio: 'inherit', windowsHide: true, env: { ...process.env, ...env } });
const task = (name) => run(process.execPath, [npmCli, 'run', name]);
const playwright = (args, env) => run(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', ...args], env);

const results = [];
function finish() {
  const decision = decideRelease(results, waived);
  writeFileSync(
    path.join(evidence, 'gates.json'),
    JSON.stringify({ version, at: new Date().toISOString(), ...decision, gates: results }, null, 2),
  );
  console.log('\n' + formatDecision(decision, results));
  return decision;
}
/** Behaviour: one try, and the release stops at the first failure. */
function must(name, fn) {
  const result = runGate(name, 'must', fn);
  results.push(result);
  if (!result.passed) {
    finish();
    process.exit(1);
  }
}
/** Timing-dependent: a few tries; the decision is made once every gate has run. */
const retry = (name, fn) => results.push(runGate(name, 'retry', fn));

must('build', () => task('build'));
must('unit-tests', () => task('test'));
must('python-tests', () => task('test:python'));
must('pdf-worker', () => task('build:worker'));
must('package', () =>
  run(process.execPath, [
    'node_modules/electron-builder/cli.js',
    '--win',
    'zip',
    `--config.directories.output=${stage}`,
  ]),
);
const exe = path.join(stage, 'win-unpacked/Enlumor.exe');
const env = { ENLUMOR_TEST_APP: exe, ENLUMOR_EVIDENCE_DIR: evidence };
// Tests tagged @timing (performance budgets, long real-time waits) are a retry gate; everything else must pass.
// A functional test gets one retry; one that passes only on the retry is listed as flaky, not hidden.
must('e2e', () => {
  const json = path.join(evidence, 'e2e.json');
  playwright(['--grep-invert', '@timing', '--retries', '1', '--reporter', 'list,json'], {
    ...env,
    PLAYWRIGHT_JSON_OUTPUT_NAME: json,
  });
  return { flaky: flakyTests(JSON.parse(readFileSync(json, 'utf8'))) };
});
must('package-contents', () => run(process.execPath, ['scripts/check-package.mjs'], env));
must('portable', () => run(process.execPath, ['scripts/check-portable.mjs', exe]));
retry('e2e-timing', () => playwright(['--grep', '@timing'], env));
for (const [label, flags] of [
  ['release', ['--thumbnails']],
  ['scanned', ['--thumbnails', '--scanned']],
])
  retry(`benchmark-${label}`, () => {
    run(process.execPath, ['scripts/benchmark.mjs', label, exe, ...flags], env);
    assertPerformance(JSON.parse(readFileSync(path.join(evidence, `${label}.json`), 'utf8')));
  });
const decision = finish();
if (!decision.release) process.exit(1);

const zip = path.join(stage, `Enlumor-${version}-win.zip`);
if (!existsSync(zip)) throw Error(`Missing ${zip}`);
const destination = path.join(root, 'release', `Enlumor-${version}-win-x64`);
const zipDestination = path.join(root, 'release', `Enlumor-${version}-win.zip`);
if (existsSync(destination) || existsSync(zipDestination))
  throw Error('Version already released; increment package version');
// Publish only after every gate passed or was waived; a blocked release leaves latest untouched.
cpSync(path.join(stage, 'win-unpacked'), destination, { recursive: true, errorOnExist: true, force: false });
copyFileSync(zip, zipDestination);
const sha256 = createHash('sha256').update(readFileSync(zipDestination)).digest('hex');
writeFileSync(`${zipDestination}.sha256`, `${sha256}  ${path.basename(zipDestination)}\n`);
writeFileSync(
  'release/latest.json.tmp',
  JSON.stringify(
    {
      version,
      exe: path.relative(path.join(root, 'release'), path.join(destination, 'Enlumor.exe')),
      zip: path.basename(zipDestination),
      sha256,
      waived: decision.waived,
      unstable: decision.unstable,
    },
    null,
    2,
  ),
);
renameSync('release/latest.json.tmp', 'release/latest.json');
console.log(`VERIFIED_RELEASE: ${version} ${zipDestination} SHA256=${sha256}`);
