import { defineConfig } from '@playwright/test'

const browserName = process.env.ATLAS_BROWSER === 'webkit' ? 'webkit' : 'chromium'
const executablePath = browserName === 'chromium' && process.env.ATLAS_CHROMIUM_PATH

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  workers: 2,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName,
    colorScheme: 'light',
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
  },
})
