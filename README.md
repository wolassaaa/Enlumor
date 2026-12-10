<p align="center">
  <img src="docs/assets/github/hero.svg" width="100%" alt="Enlumor — Read deeply. Think further. A glowing open book on a navy background." />
</p>

<h1 align="center">Enlumor</h1>
<p align="center"><strong>A quieter place to read. More room to think.</strong></p>
<p align="center">A local-first academic PDF reader with annotations and optional, passage-level AI.</p>

<p align="center">
  <a href="#getting-started"><img src="docs/assets/github/badge-windows.svg" alt="Platform: Windows" /></a>
  <a href="#ai-on-your-terms"><img src="docs/assets/github/badge-byok.svg" alt="AI: Bring your own key" /></a>
  <a href="#reading-first"><img src="docs/assets/github/badge-local.svg" alt="Reading: Local-first" /></a>
</p>

<p align="center">
  <a href="#a-real-reader">See the reader</a> ·
  <a href="#getting-started">Get started</a> ·
  <a href="https://github.com/wolassaaa/Enlumor/blob/archive/evidence-2026-12-11/docs/archive/API-COMPATIBILITY.md">Provider setup</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

---

## Stuck on a paper? Enlumor walks you through it.

Open a paper and ask it something, or just say "walk me through this one". Enlumor answers step by step and glides the page to each passage it relies on. Every quote is checked by code: it exists word for word in the paper.

<!-- TODO(owner): demo video or a GIF cut from it goes here (G1, planned for 12-24). -->

**[Download the 0.2.0 beta](https://github.com/wolassaaa/Enlumor/releases)** for Windows. Unzip and run; no Python, no account. The build is not code-signed, so the first launch may show "Windows protected your PC": choose *More info* → *Run anyway*.

### Start asking in three steps

1. Sign up on the DeepSeek platform, add a small balance and create a key on the *API Keys* page.
2. In Enlumor, open *Model settings*, pick **DeepSeek**, paste the key and choose *Save and test*. The test sends one fixed short sentence, never your paper.
3. Open a paper, choose *Surfing*, confirm what will be sent, and ask.

You pay DeepSeek directly. Nothing comes to us: your key stays encrypted on your PC, and requests go straight to DeepSeek.

### How reliable is it?

<!-- TODO(C2): fill in after the scorecard run: commit, 28 questions, default and no thinking, 3 runs each, every result with its run manifest. -->

| Question set | Questions | Passed (default thinking) | Passed (thinking off) |
| --- | --- | --- | --- |
| Pending | 28 | — | — |

Limits: only DeepSeek has been tested with a real key; other providers have only mock tests. Papers up to about 50 pages. Scanned PDFs without a text layer cannot use Surfing.

### Besides guided reading

Select a passage to translate it, say it simply, explain it, or take it to Surfing as a question. You can also copy it with its source as a citation. These send only the text you selected, and the first time in each document you are shown exactly what will be sent.

## Reading first

Research does not happen in a single answer. It happens as you read a passage, mark what matters, ask a question and return to the source.

Enlumor keeps that loop close to the paper. Ordinary reading works without an account, a cloud service or an API key. AI is an optional companion—not the price of entry.

**The long-term vision:** a cognitive companion that understands and extends your thinking. Persistent thinking models and cross-document research memory are ambitions, not delivered features.

## A real reader

<p>
  <img src="docs/assets/github/reader-windows-0.1.15.png" width="100%" alt="Enlumor Windows 0.1.15 running with a local demo PDF, a highlighted sentence and its saved annotation in the right sidebar." />
</p>

*Actual packaged Windows 0.1.15 verification capture, using an authored demo PDF. It shows reading and annotation—not a live AI result or a user study. The capture retains the interface branding used by that release.*

## What you can do

| Stay with the source | Keep your work | Ask on your terms |
| :--- | :--- | :--- |
| Search, jump, zoom and rotate. Read continuously or page by page; use document tabs and thumbnails. | Highlight, underline, strike through, add notes, arrows and ink. Undo and redo; restore local annotations and reading position. | Configure your provider and key. Surfing answers questions about the whole paper, cites passages that really exist in it and walks you to each one. |

Export annotations to a **separate PDF** while preserving the original. A local SQLite workspace holds reading state; the packaged Windows app includes its PDF-processing runtime.

### AI on your terms

- **BYOK:** choose a provider, supply your own key and pay that provider directly.
- **What is sent, stated once:** after you confirm, Surfing sends the paper's extracted text. A model that can see images may also receive the full page images it asks for, at most three per answer; a text-only model receives no images. The PDF file itself is never uploaded.
- **You stay in control:** pause, cancel or take over reading. Old or cancelled responses are guarded against.
- **Honest compatibility:** protocol adapters and local test coverage do not imply every provider or model has been tested with real credentials. See the [compatibility matrix](https://github.com/wolassaaa/Enlumor/blob/archive/evidence-2026-12-11/docs/archive/API-COMPATIBILITY.md).

### Built, being tested, imagined

| State | What it means here |
| :--- | :--- |
| **0.2.0 beta** | Reader and annotations (undo survives restarts), separate annotated PDF export, Surfing guided reading with checked quotes, and the selection tools. |
| **Still being measured** | The 28-question scorecard, providers other than DeepSeek with real keys, and first use by readers other than the author. A provider setting is not a successful live connection. |
| **Long-term vision** | Persistent cognitive modelling, cross-document research memory and additional clients. No validated public macOS or iPad release is claimed. |

## Getting started

### Run a release

Most people should use the download link above. In a development checkout, `启动 Enlumor.cmd` follows the local `release/latest.json` pointer.

### Build from source

You need **Windows, Node.js 24+, Python 3.10+** and network access for initial dependency installation.

```powershell
git clone https://github.com/wolassaaa/Enlumor.git
cd Enlumor
.\setup.ps1
npm start
```

For active development:

```powershell
npm run dev
```

Restart the development command after changing the Electron main process. For packaging and release details, see the [development notes](docs/DEVELOPMENT_NOTES.zh-CN.md).

## Engineered around reading

```text
Foreground reader       React + TypeScript + PDF.js worker
        │
        ├── Local work  Electron + SQLite workspace
        ├── Export      Bundled Python / PyMuPDF → separate PDF
        └── Optional AI Bounded passage → provider adapter → guarded response
```

Responsiveness is a design requirement, not a blanket zero-lag claim. Background work still competes for CPU and memory; real streaming and export workloads need measured acceptance.

### Check the project

```powershell
npm run typecheck
npm test
npm run test:python
npm run test:e2e
```

`npm run release:verified` builds a staged package, runs its functional and performance gates, and only updates the latest-release pointer after the gates pass. Historical results describe their recorded fixtures and machines—not every PDF or device.

## Current boundaries

- No encrypted-PDF opening, OCR or whiteboard. Scanned pages can be read but do not gain text selection/search.
- Ink tools are annotation tools, not a full illustration canvas. Original PDF content is not overwritten.
- macOS has not been built and accepted; iPad requires a separate client.
- Ordinary reading is local. **Optional AI is not an offline feature.**

## Project direction & licensing

Enlumor is independently developed, with an **open-source direction** and no mandatory Enlumor subscription proposed. Solving real academic reading problems comes before forcing a paid SaaS model.

Enlumor is licensed under the [GNU Affero General Public License v3.0 or later](LICENSE). You may use, study, modify and share it. If you distribute a modified version, or let people use one over a network, you must offer them its source under the same licence. The PDF export bundles PyMuPDF, which is also AGPL-licensed. Other dependencies are MIT or Apache-2.0.

## Explore the work

| For readers | For builders |
| :--- | :--- |
| [中文介绍](README.zh-CN.md) · [Provider compatibility](https://github.com/wolassaaa/Enlumor/blob/archive/evidence-2026-12-11/docs/archive/API-COMPATIBILITY.md) | [Feature delivery](https://github.com/wolassaaa/Enlumor/blob/archive/evidence-2026-12-11/docs/archive/FEATURES.md) · [Implementation](https://github.com/wolassaaa/Enlumor/blob/archive/evidence-2026-12-11/docs/archive/IMPLEMENTATION.md) |
| [Report a concrete reading problem](https://github.com/wolassaaa/Enlumor/issues) | [Review cadence](https://github.com/wolassaaa/Enlumor/blob/archive/evidence-2026-12-11/docs/archive/REVIEW-CADENCE.md) · [Development notes](docs/DEVELOPMENT_NOTES.zh-CN.md) |

Feedback is most useful with a reproducible task, app version and expected behaviour. Do not post API keys or private documents in an issue.

---

<p align="center"><em>Keep the paper. Extend the thinking.</em></p>
