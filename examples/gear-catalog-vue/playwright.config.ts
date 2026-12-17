import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  use: { baseURL: 'http://localhost:5173', viewport: { width: 1920, height: 1080 } },
  webServer: {
    command: 'node scripts/reset.mjs && node scripts/start.mjs',
    url: 'http://localhost:5173',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
