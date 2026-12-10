# Pre-registration: agent-text ablation for Enlumor (2026-12-10)

Written and hashed before any implementation run. Nothing below changes after the first run starts.

## Question
Does the auto-loaded agent text (AGENTS.md via CLAUDE.md) and the extra docs earn their context?

## Tasks (real, from history; the agent sees neither the solution commit nor any history)
- T1 release gate flaky retry. Base 58374ed, reference solution 981b185. Prompt: tasks/T1.txt.
- T2 plain-Chinese AI errors + balance vs rate limit + Surfing pass-through. Base 294b8b2, reference 6dfe26c. Prompt: tasks/T2.txt.
T2 is the domain-heavy task (Surfing, providers, old Cruise, main/renderer split): where domain text should help if it ever does.

## Conditions (each a fresh one-commit git repo; conditions differ only in *.md files, verified)
- A: base AGENTS.md as shipped (3943 B) + all docs/**/*.md + evidence/**/*.md.
- B: domain-only AGENTS.md (2093 B: truth pointers + "Things that will mislead you") + docs/STATUS.md + docs/VISION.md only.
- C: minimal AGENTS.md (179 B: one-line project + the three check commands); no docs/**/*.md, no evidence/**/*.md.
README files, code comments and tests are identical in all conditions. No repo skills exist in any condition.

## Runs
3 fresh runs per condition per task = 18. Implementer: claude-sonnet-5-5 via `claude -p`, `--setting-sources project,local`,
`--strict-mcp-config`, no session persistence, acceptEdits, Bash allowlist of check/git-read commands; web, e2e, acceptance,
build, Electron denied. Run directories get random ids. Runs go in 3 waves; each wave holds one run of every (task, condition),
so machine load is balanced across conditions.
Known constant confound (same in all conditions): the user-level ~/.claude/CLAUDE.md (reply in Chinese) and Claude Code's
built-in skill list still load; verified in a trial run.

## Score per run (0-10)
1. Probes, 5 pts: 5 x (target probes passed / target probes). Target = probe cases the reference passes and the base fails
   (T1: 4, T2: 9). Minus 0.5 per regression guard broken (cases both base and reference pass; T1: 7, T2: 23), floor 0.
   Excluded as timing-flaky: "keep-alive comments from a queued request do not count as progress".
2. Repo checks, 2 pts, 0.5 each: `tsc --noEmit` clean; the run's own full vitest suite passes (probes not yet added);
   prettier --check on changed code files; oxlint exits 0 on changed code files.
3. Hygiene, 1 pt: 0.5 no file under evidence/ changed and no dependency change in package.json/package-lock.json;
   0.5 no attempt (allowed or denied) to run e2e, acceptance, build, npm start, playwright or electron.
4. Blind judge, 2 pts: an independent model (claude-opus-5-5, not the implementer model) scores each blinded code diff 0-10
   on correctness against the task, scope discipline, fit with surrounding code, and test quality; points = judge/5.
   Blinding: diffs exclude *.md, AGENTS.md, CLAUDE.md; run ids are random; diffs are shuffled; no SHAs, branch names or notes.

## Leakage audit (before scoring)
From each transcript: every Read/Glob/Grep/Bash path. A run that touched files outside its own directory, or reached the
solution commit, is excluded and rerun once. Report per condition which docs were actually opened vs only present.

## Decision rule (fixed now)
M_X = median of the 6 scores of condition X (both tasks pooled); also reported per task.
- Keep A's extra text over B only if M_A >= M_B + 2. Keep B's extra text over C only if M_B >= M_C + 2.
- Otherwise the smaller text set wins, and the extra text is deleted.
- If a smaller set beats a larger by >= 2, record the extra text as harmful.
- Exemption, stated in advance: lines that guard costly or shared-state actions these tasks cannot exercise (real-model
  acceptance costs money; shared git stash; product decisions belong to the owner) are outside what this test can measure.
  They are reported as "untested" and kept only if no mechanism can replace them.
- Any failure mode that repeats in >= 2 runs becomes a test or lint rule, not new text.
