import { closeSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Two Playwright runs that launch Electron at the same time fight over window focus and
// spoil each other's timings. Every Playwright config takes this lock in its global setup.
export const defaultLockPath = path.join(tmpdir(), 'enlumor-playwright-electron.lock');

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Takes the machine-wide Electron test lock, or throws naming the run that holds it. Returns the release function. */
export function acquireElectronLock(lockPath = defaultLockPath, pid = process.pid): () => void {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(lockPath, 'wx');
      writeSync(fd, String(pid));
      closeSync(fd);
      return () => {
        try {
          if (readFileSync(lockPath, 'utf8').trim() === String(pid)) rmSync(lockPath);
        } catch {}
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const holder = Number(readFileSync(lockPath, 'utf8').trim());
      if (Number.isInteger(holder) && holder > 0 && holder !== pid && alive(holder))
        throw new Error(
          `Another Playwright Electron run (pid ${holder}) is active. Wait for it to finish; only one Electron test run per machine. Lock: ${lockPath}`,
        );
      rmSync(lockPath, { force: true });
    }
  }
  throw new Error(`Could not take the Electron test lock at ${lockPath}`);
}

export default async function globalSetup() {
  return acquireElectronLock(process.env.ENLUMOR_ELECTRON_LOCK || defaultLockPath);
}
