import { defineConfig } from '@playwright/test';

const port = Number(process.env.ADMIN_TEST_PORT || 4173);

export default defineConfig({
  testDir: './tests/e2e',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true
  },
  webServer: {
    command: 'node tests/serve.js',
    port,
    env: { ADMIN_TEST_PORT: String(port) },
    reuseExistingServer: false
  }
});
