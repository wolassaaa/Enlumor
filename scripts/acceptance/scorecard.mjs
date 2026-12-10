// C2: turns .cache/acceptance/history.jsonl into the scorecard for one commit.
// Usage: node scripts/acceptance/scorecard.mjs [--commit <sha prefix>] [--allow-dirty] [--out file.md]
// Reads only scores; history.jsonl never holds keys or model text.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Checks every run does before the questions; the plan's "28" counts them, the question total does not. */
export const SETUP_CHECKS = ['connect', 'prepare'];

/**
 * @param {string} text history.jsonl contents
 * @param {{ commit?: string, allowDirty?: boolean }} [options]
 */
export function buildScorecard(text, options = {}) {
  const runs = text
    .split('\n')
    .filter((line) => line.trim())
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    })
    .filter((r) => r.commit && r.checks);
  if (!runs.length) throw Error('SCORECARD_NO_RUNS');
  const commit = options.commit
    ? runs.find((r) => r.commit.startsWith(options.commit))?.commit
    : runs[runs.length - 1].commit;
  if (!commit) throw Error('SCORECARD_NO_COMMIT');
  const mine = runs.filter((r) => r.commit === commit);
  const dirty = mine.filter((r) => r.dirty).length;
  if (dirty && !options.allowDirty) throw Error('SCORECARD_DIRTY');
  const groups = new Map();
  for (const r of mine) {
    const key = `${r.benchmark}\u0000${r.thinking || 'default'}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const rows = [...groups.entries()].map(([key, list]) => {
    const [benchmark, thinking] = key.split('\u0000');
    const ids = [...new Set(list.flatMap((r) => Object.keys(r.checks)))];
    const checks = ids.map((id) => ({
      id,
      setup: SETUP_CHECKS.includes(id),
      passed: list.filter((r) => r.checks[id] === 'pass').length,
      runs: list.length,
    }));
    const questions = checks.filter((c) => !c.setup);
    return {
      benchmark,
      thinking,
      runs: list.length,
      models: [...new Set(list.map((r) => r.model).filter(Boolean))],
      prompts: [...new Set(list.flatMap((r) => r.prompts || []))],
      // A run that stopped at setup reports fewer checks; count its missing questions as failures.
      questionTotal: questions.length,
      questionPassRate: questions.length
        ? questions.reduce((s, c) => s + c.passed, 0) / (questions.length * list.length)
        : 0,
      allPassedEveryRun: questions.filter((c) => c.passed === c.runs).length,
      checks,
    };
  });
  rows.sort((a, b) => a.benchmark.localeCompare(b.benchmark) || a.thinking.localeCompare(b.thinking));
  return { commit, dirty, runs: mine.length, rows };
}

/** @param {ReturnType<typeof buildScorecard>} card */
export function scorecardMarkdown(card) {
  const pct = (n) => `${Math.round(n * 100)}%`;
  const out = [
    `提交 \`${card.commit.slice(0, 7)}\`，共 ${card.runs} 次运行${card.dirty ? `（其中 ${card.dirty} 次有未提交改动）` : ''}。`,
    '',
    '| 题集 | 思考 | 次数 | 题数 | 每次都过 | 平均通过率 | 模型 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...card.rows.map(
      (r) =>
        `| ${r.benchmark} | ${r.thinking} | ${r.runs} | ${r.questionTotal} | ${r.allPassedEveryRun}/${r.questionTotal} | ${pct(r.questionPassRate)} | ${r.models.join('、')} |`,
    ),
    '',
    '题数不含每次都要做的两步准备（连接、准备全文）。',
  ];
  for (const r of card.rows) {
    out.push('', `### ${r.benchmark} · ${r.thinking}`, '', '| 检查 | 通过 |', '| --- | --- |');
    for (const c of r.checks) out.push(`| ${c.id}${c.setup ? '（准备）' : ''} | ${c.passed}/${c.runs} |`);
  }
  return out.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2),
    flag = (name) => {
      const i = args.indexOf(name);
      return i >= 0 ? args[i + 1] : undefined;
    };
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'),
    history = path.join(root, '.cache', 'acceptance', 'history.jsonl');
  if (!existsSync(history)) {
    console.error(`No ${history}. Run scripts/acceptance/run-acceptance.ps1 first.`);
    process.exit(1);
  }
  const reasons = {
    SCORECARD_NO_RUNS: 'No run in history.jsonl has a commit (runs before C1 do not count).',
    SCORECARD_NO_COMMIT: 'No run matches --commit.',
    SCORECARD_DIRTY: 'Some runs on this commit had uncommitted changes. Commit and rerun, or pass --allow-dirty.',
  };
  let markdown;
  try {
    markdown = scorecardMarkdown(
      buildScorecard(readFileSync(history, 'utf8'), {
        commit: flag('--commit'),
        allowDirty: args.includes('--allow-dirty'),
      }),
    );
  } catch (error) {
    console.error(reasons[error.message] || error.message);
    process.exit(1);
  }
  const out = flag('--out');
  if (out) writeFileSync(out, markdown);
  process.stdout.write(markdown);
}
