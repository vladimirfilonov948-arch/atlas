import { defineConfig } from '@playwright/test'

const executablePath = process.env.ATLAS_CHROMIUM_PATH
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  workers: 1,
  outputDir: '../audit-results/playwright',
  timeout: 240_000,
  use: {
    baseURL: 'http://127.0.0.1:4183', browserName: 'chromium',
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4183 --strictPort',
    cwd: '..', url: 'http://127.0.0.1:4183', reuseExistingServer: true,
  },
})
