import { defineConfig, devices } from '@playwright/test'

// End-to-end tests: npm run e2e (headless) or npm run e2e:headed. They start their own Vite on port 5181, so the
// dev server on 5180 can stay open; the reasoner on 8095 is reused if it is running, else started.
// The browser: the installed Microsoft Edge on Windows (no download); set E2E_BROWSER=chromium to use Playwright's own
// Chromium instead (CI does, after `npx playwright install chromium`).
const channel = process.env.E2E_BROWSER ?? (process.platform === 'win32' ? 'msedge' : 'chromium')
const PORT = 5181

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: channel,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, ...(channel === 'chromium' ? {} : { channel }) },
    },
  ],
  webServer: [
    {
      command: 'npm run reasoner',
      url: 'http://127.0.0.1:8095/health',
      reuseExistingServer: true,
      timeout: 300_000,
    },
    {
      command: `npx vite --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
})
