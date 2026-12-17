import { defineConfig } from '@playwright/test';

// Frontend only (doc 04): no API server; the simulator answers /api from contracts/.
export default defineConfig({
  testDir: 'sim',
  workers: 1,
  use: { baseURL: 'http://localhost:5173', viewport: { width: 1920, height: 1080 } },
  webServer: { command: 'npx vite', url: 'http://localhost:5173', reuseExistingServer: false, timeout: 60_000 },
});
