# Enlumor — notes for coding agents

Local-first PDF reading workspace: Electron + TypeScript + React, Python (PyMuPDF) sidecar.
Surfing is the in-app reading agent. AGPL-3.0-or-later.

Current state and next step: [docs/STATUS.md](docs/STATUS.md). Any other doc that calls itself
"current" is out of date. Direction and non-goals: [docs/VISION.md](docs/VISION.md);
[docs/BACKLOG.md](docs/BACKLOG.md) is ideas, not authorised work. Old Cruise was removed on 2026-12-05; docs that still describe it, and
the `CRUISE_*` error codes, are leftovers.

Mechanical rules are in CI (`.github/workflows/ci.yml`) and `tests/repo-guards.test.ts`, not here.

- Setup once with `./setup.ps1`. In a fresh worktree run `npm ci` and link or create `.venv`.
- Done means typecheck, `npm test` and `npm run test:python` pass with their output pasted. Say
  plainly what you did not run.
- `npm run acceptance` makes real model calls and costs money: ask the owner first. Only DeepSeek
  has been verified with a real key; other providers are covered by fakes.
- Never use bare `git stash`; other sessions share it. Use a WIP commit.
- Product decisions (what Surfing is for, features to cut, providers to keep) belong to the
  owner. Write the options down; do not decide them in code.
- The benchmark headline scores are single runs across code versions; do not quote them as stable.
