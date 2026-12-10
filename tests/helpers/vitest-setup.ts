import { existsSync } from 'node:fs';
import path from 'node:path';

// Several suites run the PyMuPDF sidecar from .venv. Without it they fail one by one with ENOENT;
// stop once, up front, and say how to fix it.
export default function setup() {
  if (process.env.ENLUMOR_PYTHON) return;
  const python = path.resolve('.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  if (!existsSync(python))
    throw new Error(
      `No Python sidecar at ${python}. Run ./setup.ps1, or in a fresh worktree link the main checkout's .venv (New-Item -ItemType Junction). ENLUMOR_PYTHON overrides the path.`,
    );
}
