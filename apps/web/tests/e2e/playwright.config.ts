import { defineConfig } from '@playwright/test';

/**
 * Standalone Playwright E2E configuration for OpsPilot Web.
 *
 * Projects:
 *  - `mock-auth`: `VITE_USE_MOCKS=true` on :5177 — exercises Login -> 6-box Email OTP mock flow.
 *  - `api-security`: `VITE_USE_MOCKS=false` on :5176 — deterministically intercepts `/api/v1/*`
 *    via `page.route` to verify evidence/hypotheses, XSS non-execution, viewer RBAC guard,
 *    approval modal diff/rollback, and postmortem Markdown download.
 *
 * Run:
 *   npx --yes @playwright/test test --config=apps/web/tests/e2e/playwright.config.ts
 */
const apiBaseURL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:5176';
const mockBaseURL = process.env.E2E_MOCK_BASE_URL ?? 'http://127.0.0.1:5177';

export default defineConfig({
  testDir: '.',
  timeout: 30_000,
  expect: {
    timeout: 8_000,
  },
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    acceptDownloads: true,
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROME_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHROME_CHANNEL } : {}),
  },
  projects: [
    {
      name: 'mock-auth',
      testMatch: ['auth-otp.spec.ts', 'landing.spec.ts'],
      use: { baseURL: mockBaseURL },
    },
    {
      name: 'api-security',
      testMatch: 'opspilot.spec.ts',
      use: { baseURL: apiBaseURL },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : [
        {
          command: 'pnpm --filter @opspilot/web exec vite build --outDir dist-e2e-api && pnpm --filter @opspilot/web exec vite preview --outDir dist-e2e-api --port 5176 --strictPort --host 127.0.0.1',
          url: apiBaseURL,
          reuseExistingServer: !process.env.CI,
          timeout: 90_000,
          env: {
            VITE_USE_MOCKS: 'false',
            VITE_API_BASE_URL: 'http://localhost:4010/api/v1',
            VITE_WS_URL: 'http://localhost:4010',
          },
        },
        {
          command: 'pnpm --filter @opspilot/web exec vite build --outDir dist-e2e-mock && pnpm --filter @opspilot/web exec vite preview --outDir dist-e2e-mock --port 5177 --strictPort --host 127.0.0.1',
          url: mockBaseURL,
          reuseExistingServer: !process.env.CI,
          timeout: 90_000,
          env: {
            VITE_USE_MOCKS: 'true',
          },
        },
      ],
});
