import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { assertRealModelApproved } from './helpers/acceptance-setup';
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

  // Agents run `npm test` but rarely `npm run format:check`; 12 of 18 runs in the 2026-12-10 ablation left
  // unformatted code that only CI caught. Failing here puts it in front of them.
  it('code is formatted with Prettier (fix: npm run format)', async () => {
    const prettier = await import('prettier');
    const ignorePath = path.join(root, '.prettierignore');
    const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
    })
      .split('\0')
      .filter((f) => /\.(ts|tsx|mts|mjs|js|css)$/.test(f));
    const unformatted: string[] = [];
    for (const file of files) {
      const full = path.join(root, file);
      let source: string;
      try {
        source = readFileSync(full, 'utf8');
      } catch {
        continue; // deleted in the working tree
      }
      const info = await prettier.getFileInfo(full, { ignorePath });
      if (info.ignored || !info.inferredParser) continue;
      const options = await prettier.resolveConfig(full);
      if (!(await prettier.check(source, { ...options, filepath: full }))) unformatted.push(file);
    }
    expect(unformatted, 'Run `npm run format` to fix these files').toEqual([]);
  }, 60_000);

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
    expect(read('playwright.config.ts')).toContain("globalSetup: './tests/helpers/electron-lock.ts'");
    // acceptance-setup takes the same lock after checking the owner's approval
    expect(read('playwright.acceptance.config.ts')).toContain("globalSetup: './tests/helpers/acceptance-setup.ts'");
    expect(read('tests/helpers/acceptance-setup.ts')).toContain('acquireElectronLock(');
    expect(read('playwright.config.ts')).toMatch(/ENLUMOR_EVIDENCE_DIR \?\?= '\.cache\//);
    expect(read('.gitignore')).toMatch(/^\.cache\/$/m);
  });
});

describe('electron test lock', () => {
  const dirs: string[] = [];
  const lockFile = () => {
    dirs.push(mkdtempSync(path.join(tmpdir(), 'enlumor-lock-')));
    return path.join(dirs[dirs.length - 1], 'electron.lock');
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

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

describe('real-model acceptance gate', () => {
  it('refuses to run unless the owner started it', () => {
    expect(() => assertRealModelApproved({})).toThrow(/costs money/);
    expect(() => assertRealModelApproved({ ENLUMOR_REAL_MODEL_OK: '1' })).not.toThrow();
    expect(read('scripts/acceptance/run-acceptance.ps1')).toContain("$env:ENLUMOR_REAL_MODEL_OK = '1'");
  });
});
