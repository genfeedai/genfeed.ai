import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/**
 * Provider-twin E2E config. Runs the real web app, API and workers against
 * local twins of every third-party provider (`packages/twins`).
 *
 * Like the release config, this one owns no `webServer`, global setup or
 * mock fixtures: `scripts/twins/run-twins-e2e.mjs` boots the whole stack and
 * is the only place that sets the proxy variables and the test CA. It runs
 * nightly and at the release gate, never on a pull request (#12045).
 */

const isCI = !!process.env.CI;
const appBaseURL = process.env.APP_BASE_URL || 'http://localhost:3000';
const playwrightRoot = path.resolve(process.cwd(), 'playwright');
const artifactsRoot = path.join(playwrightRoot, 'artifacts');

export default defineConfig({
  forbidOnly: isCI,
  fullyParallel: false,
  outputDir: path.join(artifactsRoot, 'results', 'twins'),
  projects: [
    {
      name: 'twins',
      use: { ...devices['Desktop Chrome'], baseURL: appBaseURL },
    },
  ],
  reporter: [
    ['list'],
    [
      'html',
      {
        open: 'never',
        outputFolder: path.join(artifactsRoot, 'report'),
      },
    ],
    ...(isCI ? [['github'] as const] : []),
  ],
  retries: 0,
  testDir: path.join(playwrightRoot, 'e2e', 'tests', 'twins'),
  timeout: 90000,
  use: {
    actionTimeout: 15000,
    navigationTimeout: 30000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    viewport: { height: 720, width: 1280 },
  },
  workers: 1,
});
