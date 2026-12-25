import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 60000,
  use: {
    browserName: 'chromium',
    actionTimeout: 9000,
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    headless: true,
    viewport: { width: 1440, height: 920 },
    serviceWorkers: 'block',
    screenshot: 'only-on-failure',
  },
});
