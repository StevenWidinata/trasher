import { defineConfig, devices } from '@playwright/test'

const PORT = 4317

/**
 * End-to-end tests against a production build, served with the same headers
 * as the live site (CSP, cross-origin isolation), so the service worker and
 * the multi-threaded model run as they do for real.
 */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  // The model takes a few seconds to start on the CPU.
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  // Two at a time: each one runs the model on up to four CPU threads.
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${PORT}/`,
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
    permissions: ['camera'],
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
})
