import { mkdirSync } from 'node:fs';
import path from 'node:path';

/** The folder a spec writes screenshots and metrics into: under ENLUMOR_EVIDENCE_DIR when it is set (release runs,
 * agents), otherwise its own folder in evidence/, which is tracked and should change only on purpose. */
export function evidenceDir(folder: string) {
  const base = process.env.ENLUMOR_EVIDENCE_DIR;
  const dir = base ? path.join(base, folder) : path.join('evidence', folder);
  mkdirSync(dir, { recursive: true });
  return dir;
}
