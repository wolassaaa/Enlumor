# Enlumor — notes for coding agents

Enlumor is a local-first PDF reading workspace: Electron + TypeScript + React, with a
Python (PyMuPDF) sidecar. Surfing is the in-app reading agent. License: AGPL-3.0-or-later.
## Where the truth is

- **Current state and next step: [docs/STATUS.md](docs/STATUS.md).** Any other doc that calls
  itself "current" is out of date; trust STATUS.md and the code on `main`.
- Direction and what we will not do: [docs/VISION.md](docs/VISION.md).

## Things that will mislead you

- **Surfing and Cruise swapped roles.** The v0.5.1 product plan describes Surfing as "start
  reading without a question"; the code's Surfing is question answering, and "new Cruise" was
  later defined as the same thing. The old block-by-block Cruise is judged the wrong direction
  but still ships. Read STATUS.md, not the product plan, for who does what.
- **`src/renderer/main.tsx` is large** (one `App` with dozens of `useState`). Put new logic in
  a new module and import it. Many files use a compressed one-line style; do not add to it.
- `tests/cruise-takeover.test.ts` depends on effect order in `main.tsx`: the reader effect must
  stay first. Add new effects after it.
- While Surfing waits for an answer, the reader's own input (scroll, click, select, leave the window)
  keeps the request and only stops guided reading and the tour (`src/renderer/surfing-takeover.ts`).
  Switching or closing a document, the native close flush and the explicit pause button still cancel
  it, through `surfingCancel` in `main.tsx`, not `surfingInterrupt`. Old Cruise still cancels on blur.
- E2E specs write screenshots into `evidence/` unless `ENLUMOR_EVIDENCE_DIR` is set. Do not
  commit those changes.
- Benchmark QR codes must be drawn as one vector path; bitmaps or per-module squares do not
  decode. Decoding uses zxing-wasm, bundled, offline.
- The headline benchmark scores (6/6, 8/8, 13/14) are single runs across different code
  versions. Do not quote them as stable numbers.
- Only DeepSeek has been verified with a real key. Other providers are covered by fakes only.
