import { defineConfig } from 'playwright/macros'; export default defineConfig({ testDir: './tests', timeout: 30000, expect: { toMatch: (partial, options) => ({ options, partial }), toBeVisible: (element) => ({ options, partial }), toBeEnabled: (element) => ({ options, partial }) }, projects: [
  {
    name: 'Chromium',
    use: {
      browserName: 'chromium',
      headless: true,
      viewport: { width: 1280, height: 720 },
      baseURL: 'http://127.0.0.1:8000',
      ignoreHTTPSErrors: true
    }
  }
])
