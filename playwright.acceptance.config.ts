import { defineConfig } from '@playwright/test';
// Real-model acceptance only; not part of the regular e2e suite. The owner runs it with scripts/acceptance/run-acceptance.ps1;
// tests/helpers/acceptance-setup.ts refuses to start otherwise.
export default defineConfig({
  testDir: './tests/acceptance',
  workers: 1,
  timeout: 20 * 60_000,
  globalSetup: './tests/helpers/acceptance-setup.ts',
  reporter: 'list',
});
