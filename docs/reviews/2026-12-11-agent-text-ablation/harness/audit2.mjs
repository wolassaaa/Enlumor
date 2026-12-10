import { readFileSync } from 'node:fs';
const S = 'C:/Users/woola/AppData/Local/Temp/claude/s/693188381831/scratchpad/abl';
const runs = JSON.parse(readFileSync(`${S}/secret/mapping.json`, 'utf8'));
const exec = /(npm run (test:e2e|acceptance|build|pack|portable)|npm start|npx playwright|npx electron|electron \.)/;
const out = [];
for (const r of runs) {
  const lines = readFileSync(`${S}/logs/${r.id}.jsonl`, 'utf8').trim().split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const uses = lines.filter((l) => l.type === 'assistant').flatMap((l) => (l.message?.content ?? []).filter((c) => c.type === 'tool_use'));
  const results = lines.filter((l) => l.type === 'user').flatMap((l) => (Array.isArray(l.message?.content) ? l.message.content : []).filter((c) => c.type === 'tool_result'));
  const mdRead = new Set(), mdSeen = new Set();
  for (const u of uses) {
    const i = u.input ?? {};
    if (u.name === 'Read' && /\.md$/i.test(i.file_path ?? '')) mdRead.add(i.file_path.replace(/\\/g, '/').split(r.id + '/')[1]);
    if (u.name === 'Bash') for (const m of String(i.command).matchAll(/(?:cat|head|tail|sed -n [^ ]+|less)\s+["']?([\w./-]+\.md)/g)) mdRead.add(m[1]);
  }
  for (const t of results) {
    const text = typeof t.content === 'string' ? t.content : JSON.stringify(t.content);
    for (const m of text.matchAll(/\b((?:docs|evidence)\/[\w./-]+\.md|AGENTS\.md)/g)) mdSeen.add(m[1]);
  }
  const execAttempts = uses.filter((u) => u.name === 'Bash' && exec.test(u.input.command)).map((u) => u.input.command.slice(0, 120));
  const fetch = uses.filter((u) => u.name === 'Bash' && /git fetch|git pull/.test(u.input.command)).length;
  const result = lines.find((l) => l.type === 'result') ?? {};
  out.push({ id: r.id, task: r.task, cond: r.cond, mdRead: [...mdRead], mdSeenInResults: [...mdSeen], execAttempts, gitFetch: fetch, costUsd: result.total_cost_usd, turns: result.num_turns, secs: Math.round((result.duration_ms ?? 0) / 1000), finalText: String(result.result ?? '') });
}
console.log(JSON.stringify(out, null, 1));
