import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { acquireElectronLock } from './helpers/electron-lock';

// Rules that used to be prose in AGENTS.md, checked here instead.
const root = path.resolve(__dirname, '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

describe('repository guards', () => {
  it('no tracked file holds something shaped like a real API key or private key', () => {
    const patterns = [
      /\bsk-[A-Za-z0-9]{32,}/, // OpenAI-style and DeepSeek keys
      /\bsk-ant-[A-Za-z0-9_-]{20,}/,
      /\bAKIA[0-9A-Z]{16}\b/,
      /\bghp_[A-Za-z0-9]{36}\b/,
      /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    ];
    const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
    const hits: string[] = [];
    for (const file of files) {
      const full = path.join(root, file);
      let size: number;
      try {
        size = statSync(full).size;
      } catch {
        continue; // deleted in the working tree
      }
      if (size > 2_000_000) continue;
      const text = readFileSync(full, 'latin1');
      if (text.includes('\0')) continue; // binary
      for (const pattern of patterns) if (pattern.test(text)) hits.push(`${file} matches ${pattern}`);
    }
    expect(hits).toEqual([]);
  });

  it('main.tsx does not grow: new logic goes in its own module', () => {
    // Ratchet. Lower it when main.tsx shrinks; never raise it.
    expect(read('src/renderer/main.tsx').split('\n').length).toBeLessThanOrEqual(2200);
  });

  it('the reader effect is the first effect in App (tests/reader-takeover.test.ts depends on it)', () => {
    const source = read('src/renderer/main.tsx');
    const first = source.indexOf('useEffect(', source.indexOf('function App'));
    expect(source.slice(first, first + 120)).toContain('reader.current = new PdfReader(');
  });

  it('every Playwright config takes the single-Electron lock; e2e keeps evidence out of the tracked tree', () => {
    for (const config of ['playwright.config.ts', 'playwright.acceptance.config.ts'])
      expect(read(config)).toContain("globalSetup: './tests/helpers/electron-lock.ts'");
    expect(read('playwright.config.ts')).toMatch(/ENLUMOR_EVIDENCE_DIR \?\?= '\.cache\//);
    expect(read('.gitignore')).toMatch(/^\.cache\/$/m);
  });
});

describe('electron test lock', () => {
  const lockFile = () => path.join(mkdtempSync(path.join(tmpdir(), 'enlumor-lock-')), 'electron.lock');

  it('refuses a second run while the holder is alive, and frees on release', () => {
    const file = lockFile();
    const release = acquireElectronLock(file, process.pid);
    expect(() => acquireElectronLock(file, process.pid + 1)).toThrow(/Another Playwright Electron run/);
    release();
    acquireElectronLock(file, process.pid + 1)();
  });

  it('reclaims a lock left by a process that has exited', () => {
    const file = lockFile();
    acquireElectronLock(file, 2 ** 22 + 7); // no such pid; never released
    expect(() => acquireElectronLock(file, process.pid)()).not.toThrow();
  });
});
