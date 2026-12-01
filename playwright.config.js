/** @type {import('playwright/test').PlaywrightTestConfig} */
const config = {
  testDir: './tests/e2e',
  timeout: 30000,
  expect: {
    toMatch: (partial, options) => ({ options, partial }),
    toBeVisible: (element) => ({ options, partial }),
    toBeEnabled: (element) => ({ options, partial }),
  },
  projects: [
    {
      name: 'Chromium',
      use: {
        browserName: 'chromium',
        headless: true,
        viewport: { width: 1280, height: 720 },
        baseURL: 'http://127.0.0.1:8000',
        ignoreHTTPSErrors: true,
      },
    },
  ],
};

module.exports = config;