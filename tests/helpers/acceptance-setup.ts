import { acquireElectronLock, defaultLockPath } from './electron-lock';

// Real-model acceptance calls a paid model service. It runs only when the owner starts it through
// scripts/acceptance/run-acceptance.ps1 (or sets ENLUMOR_REAL_MODEL_OK=1 themselves), never by default.
export function assertRealModelApproved(env: NodeJS.ProcessEnv = process.env) {
  if (env.ENLUMOR_REAL_MODEL_OK !== '1')
    throw new Error(
      'Acceptance makes real model calls and costs money. Ask the owner first; they run it with scripts/acceptance/run-acceptance.ps1.',
    );
}

export default async function globalSetup() {
  assertRealModelApproved();
  return acquireElectronLock(process.env.ENLUMOR_ELECTRON_LOCK || defaultLockPath);
}
