# Agent-text ablation, 2026-12-10/11

Does the text auto-loaded for coding agents (AGENTS.md via CLAUDE.md) and the docs beside it earn its
context? Method, scoring and the decision rule were fixed and hashed before the first run:
[PREREG.md](PREREG.md), [PREREG.sha256](PREREG.sha256) (all 14 hashed files unchanged at scoring).

## Setup in one paragraph

Two real tasks from history, re-done from their parent commit with the answer and all git history hidden:
T1 release-gate flaky retry (`981b185`), T2 plain-Chinese model errors and Surfing pass-through (`6dfe26c`,
the domain-heavy one). Three conditions that differ only in `*.md` files (checked: zero non-markdown
differences): A full AGENTS.md (3943 B) and all docs; B domain-only AGENTS.md (2093 B) plus STATUS and
VISION; C a 179-byte AGENTS.md and no docs. 3 fresh `claude -p` runs (claude-sonnet-5-5) per condition
per task, 18 in all, in 3 balanced waves. Scored by hidden probe tests calibrated on the real solution
(5 pts), typecheck / full vitest / prettier / oxlint (2), hygiene (1) and a blind judge, claude-opus-5-5,
on shuffled diffs with markdown, run ids and SHAs removed (2). Deviations: [DEVIATIONS.txt](DEVIATIONS.txt).

## Scorecard

| Condition | Text auto-loaded | Median, all 6 | T1 median | T2 median | Mean cost | Mean time |
| --- | --- | --- | --- | --- | --- | --- |
| A full | 3943 B + ~70 docs | **9.55** | 10.0 | 9.10 | $0.25 | 130 s |
| B domain | 2093 B + 2 docs | **9.50** | 9.5 | 8.74 | $0.24 | 94 s |
| C minimal | 179 B | **9.12** | 10.0 | 8.80 | $0.26 | 119 s |

Per run: [scorecard.json](scorecard.json). Decision rule: keep the larger set only if its median is at
least 2 points higher. A over B: +0.05. B over C: +0.38. **Neither passes; the minimal set wins.** No
smaller set beat a larger one by 2, so no text is recorded as harmful. Counting the one timing-flaky vitest
failure (run `abf58b`, passes 3/3 on rerun) as a pass moves C's median to 9.30; the decision is the same.

What this can and cannot say: scores sit near the ceiling, n is 3 per cell and both prompts specified
the public API, so the test only detects large effects. It shows no measurable benefit from the extra
text. It does not prove there is none for vaguer tasks.

## Which docs were opened

From the tool calls in all 18 transcripts (no run read or ran anything outside its own folder, none
looked for the solution, none launched e2e, a build or Electron):

- `docs/STATUS.md`: read once (T2, condition A). No other run in any condition opened a doc.
- Every other file under `docs/` and `evidence/` (about 70 in condition A, 2 in B): never opened.
- AGENTS.md: never opened as a file. It reaches the agent only through auto-loading.

## Where the extra text helped or hurt

- Helped: nothing measurable. The one STATUS.md read (A) scored 9.1 on T2, the condition's median.
- Hurt, slightly: one A run tried `git fetch` because the old AGENTS.md says to fetch first (denied by
  the allowlist; there was no remote). Time on T2 shows no pattern tied to text: A and C both 162 s,
  B 103 s.
- Neutral: the judge's T2 deductions (AI_FAILED left unmapped, double translation, extra scope) appear
  in every condition; none of them is addressed by any of the three texts.

## Failure modes turned into checks, not text

- **Unformatted code: 12 of 18 runs, every condition; 0 runs ran Prettier.** Agents do run `npm test`,
  so `tests/repo-guards.test.ts` now fails on unformatted code and says `npm run format`.
- Paid acceptance runs: not exercised by these tasks, so no measurement. The rule was text; it is now
  `tests/helpers/acceptance-setup.ts`, which refuses to start unless `scripts/acceptance/run-acceptance.ps1`
  (the owner's runner) set `ENLUMOR_REAL_MODEL_OK=1`.
- Fresh worktree without `.venv`: was text; now `tests/helpers/vitest-setup.ts` stops `npm test` up front
  with the fix.

## What was deleted from AGENTS.md

Everything that was not in condition C, except two lines the pre-registration exempted as untested and
that no mechanism can replace: never bare `git stash` (shared state) and product decisions belong to the
owner. The pointers to STATUS / VISION / BACKLOG, the old-Cruise note, the provider and benchmark caveats,
the setup notes and the "done means" wording are gone. The docs themselves are untouched; whether to
archive them is the owner's call.
