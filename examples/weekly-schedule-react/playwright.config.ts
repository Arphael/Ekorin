import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  use: { baseURL: 'http://localhost:5174', viewport: { width: 1080, height: 1920 } },
  webServer: {
    command: 'node scripts/reset.mjs && node scripts/start.mjs',
    url: 'http://localhost:5174',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
