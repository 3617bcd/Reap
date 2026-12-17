import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:3100',
    viewport: { width: 1600, height: 900 },
  },
  webServer: {
    command: 'npm run build && npm run start',
    url: 'http://localhost:3100',
    reuseExistingServer: true,
    timeout: 240_000,
  },
});
