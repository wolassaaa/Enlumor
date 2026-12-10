import { defineConfig } from '@playwright/test';
// Specs write screenshots to ENLUMOR_EVIDENCE_DIR or else into the tracked evidence/ folder.
// Default it to an ignored folder so a test run never dirties the repository.
process.env.ENLUMOR_EVIDENCE_DIR ??= '.cache/e2e-evidence';
export default defineConfig({
  testDir: './tests/e2e',
  workers: 1,
  timeout: 60000,
  globalSetup: './tests/helpers/electron-lock.ts',
  use: { trace: 'retain-on-failure' },
  reporter: 'list',
});
