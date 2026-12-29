import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import {
  liveApiHostname,
  playwrightApiEndpoint,
} from '../e2e/config/environment';

/**
 * Local-only: hydrate the Playwright RUNNER process from `apps/web/.env.local`
 * when `E2E_AUTHED_LOCAL=1`.
 *
 * Why this exists: `next dev` auto-loads `apps/web/.env.local`, so the web
 * server already sees local env. The runner that executes `auth.setup.ts` does
 * NOT — it runs from the repo root and only sees its own env.
 *
 * Safety: gated behind an explicit flag (never runs for the mocked `app-core`
 * suite), never overrides an already-set var (so the launching script's
 * NEXT_PUBLIC_PLAYWRIGHT_TEST=false wins), and logs only KEY NAMES — never values.
 */
function loadDevEnvLocal(): void {
  if (process.env.E2E_AUTHED_LOCAL !== '1') {
    return;
  }

  const envPath = path.resolve(process.cwd(), 'apps/web/.env.local');
  if (!fs.existsSync(envPath)) {
    console.warn(
      `[e2e] E2E_AUTHED_LOCAL=1 but ${envPath} not found — better-auth-setup may fail with a missing-key error.`,
    );
    return;
  }

  const loaded: string[] = [];
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const eq = trimmed.indexOf('=');
    if (eq <= 0) {
      continue;
    }
    const key = trimmed.slice(0, eq).trim();
    if (process.env[key] !== undefined) {
      continue; // already set (e.g. script-provided) — existing env wins
    }
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
    loaded.push(key);
  }

  if (loaded.length > 0) {
    console.log(
      `[e2e] Loaded ${loaded.length} keys from apps/web/.env.local: ${loaded.join(', ')}`,
    );
  }
}

loadDevEnvLocal();

/**
 * Playwright Configuration for E2E Tests
 *
 * This configuration sets up comprehensive E2E testing for the Genfeed Studio app.
 *
 * Key Features:
 * - All API calls are mocked to prevent real backend operations
 * - Authentication is mocked via Better Auth fixtures
 * - Tests run in parallel for faster execution
 * - Multiple browser and device configurations supported
 *
 * CRITICAL: The default `app-core` project uses API interceptors to mock all
 * responses — no real AI generation, billing, or external service calls occur.
 * The opt-in `app-authed` project is the one exception: it reuses a valid
 * Better Auth storageState so protected routes exercise the genuine
 * authMiddleware path. That project is flag-gated (E2E_AUTHED_ENABLED) and
 * never runs as part of the default mocked suite.
 *
 * @see https://playwright.dev/docs/test-configuration
 */

const isCI = !!process.env.CI;
const shouldSkipWebServer = process.env.PLAYWRIGHT_SKIP_WEBSERVER === '1';
const appBaseURL =
  process.env.APP_BASE_URL || process.env.BASE_URL || 'http://127.0.0.1:3000';
const appWebServerUrl =
  process.env.PLAYWRIGHT_WEB_SERVER_URL || `${appBaseURL}/playwright-ready`;
const playwrightRoot = path.resolve(process.cwd(), 'playwright');
const artifactsRoot = path.join(playwrightRoot, 'artifacts');
const e2eRoot = path.join(playwrightRoot, 'e2e');
const appWebAppPath = path.resolve(
  process.cwd(),
  process.env.PLAYWRIGHT_WEB_APP_PATH || 'apps/web',
);
const appPlaywrightWebServerEnv = {
  ...process.env,
  NEXT_PUBLIC_API_ENDPOINT: playwrightApiEndpoint,
  NEXT_PUBLIC_APPS_APP_ENDPOINT:
    process.env.NEXT_PUBLIC_APPS_APP_ENDPOINT || 'http://localhost:3000',
  NEXT_PUBLIC_PLAYWRIGHT_TEST:
    process.env.NEXT_PUBLIC_PLAYWRIGHT_TEST || 'true',
  // Banner-only skip. Authed runs set NEXT_PUBLIC_PLAYWRIGHT_TEST=false so
  // proxy.ts still exercises real Better Auth. Do not reuse `__playwright_test`.
  NEXT_PUBLIC_PLAYWRIGHT_BANNER_SKIP:
    process.env.NEXT_PUBLIC_PLAYWRIGHT_BANNER_SKIP || 'true',
  NEXT_PUBLIC_WS_ENDPOINT:
    process.env.NEXT_PUBLIC_WS_ENDPOINT || 'http://genfeed.localhost:3111',
  PLAYWRIGHT_TEST: 'true',
};
function shellQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\"'\"'") + "'";
}

function ownedDevServerCommand(command: string): string {
  const wrapper = path.resolve(
    process.cwd(),
    'scripts/dev/run-playwright-app.ts',
  );
  return [
    'bun run',
    shellQuote(wrapper),
    shellQuote(appWebAppPath),
    shellQuote(command),
  ].join(' ');
}

// Bind the web server dual-stack (IPv6 `::`, which also serves IPv4 127.0.0.1).
// proxy.ts self-proxies to `localhost`, which resolves to ::1 first; binding
// IPv4-only (127.0.0.1) made every SSR page 500 with ECONNREFUSED ::1:3000.
const appCiWebServerCommand =
  process.env.PLAYWRIGHT_APP_COMMAND_CI ||
  process.env.PLAYWRIGHT_WEB_SERVER_COMMAND_CI ||
  `bun run --cwd ${appWebAppPath} start -- --hostname ::`;
const appDevWebServerCommand =
  process.env.PLAYWRIGHT_APP_COMMAND ||
  process.env.PLAYWRIGHT_WEB_SERVER_COMMAND ||
  `bun run --cwd ${appWebAppPath} dev -- --hostname ::`;

function readPositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }

  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

function readNonNegativeIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) {
    return fallback;
  }

  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

const expectTimeout = readPositiveIntEnv('E2E_EXPECT_TIMEOUT_MS', 60000);
const testTimeout = readPositiveIntEnv('E2E_TEST_TIMEOUT_MS', 120000);
// A pass-on-retry test is a flake. CI allows one retry so a transient runner
// failure does not sink a run, and the run summary lists every test that
// needed it (#6231). E2E_RETRIES can lower this in CI but never raise it.
const MAX_CI_RETRIES = 1;
const requestedRetryCount =
  process.env.E2E_RETRIES === undefined
    ? isCI
      ? MAX_CI_RETRIES
      : 0
    : readNonNegativeIntEnv('E2E_RETRIES', 0);
const retryCount = isCI
  ? Math.min(requestedRetryCount, MAX_CI_RETRIES)
  : requestedRetryCount;
const shouldRunAuthedProject =
  process.env.E2E_AUTHED_ENABLED === '1' ||
  process.env.E2E_AUTHED_LOCAL === '1';

export default defineConfig({
  expect: {
    timeout: expectTimeout, // Dev-route content can take longer to hydrate in this app
  },
  forbidOnly: isCI,

  // Test execution settings
  fullyParallel: true,

  // Global setup - runs once before all tests
  globalSetup: path.join(e2eRoot, 'global-setup.ts'),

  // Output directories
  outputDir: path.join(artifactsRoot, 'results'),

  // Test project configurations
  projects: [
    ...(shouldRunAuthedProject
      ? [
          {
            name: 'better-auth-setup',
            testDir: e2eRoot,
            testMatch: /auth\.setup\.ts/,
            use: {
              ...devices['Desktop Chrome'],
              baseURL: appBaseURL,
            },
          },
        ]
      : []),
    {
      name: 'app-core',
      // app-core mocks auth and never establishes a real session. The
      // *.authed.spec.ts smoke runs ONLY under `app-authed`, which supplies a
      // genuine Better Auth storageState from better-auth-setup.
      testIgnore: [
        /marketplace\/.+\.spec\.ts/,
        /website\/.+\.spec\.ts/,
        /\.authed\.spec\.ts/,
        /twins\/.+\.spec\.ts/,
      ],
      use: {
        ...devices['Desktop Chrome'],
        baseURL: appBaseURL,
        launchOptions: {
          args: [
            '--disable-web-security', // For API mocking
            // CI builds bake in the live API address. Requests sent while a page
            // closes (keepalive saves) skip page.route, so make that host
            // unreachable. Mocked routes are answered before any DNS lookup.
            `--host-resolver-rules=MAP ${liveApiHostname} ~NOTFOUND`,
          ],
        },
        // Mocked API routes must own every request. An active production PWA
        // worker bypasses Playwright routing and leaks fake auth to the live API.
        serviceWorkers: 'block',
      },
    },
    ...(shouldRunAuthedProject
      ? [
          {
            name: 'app-authed',
            dependencies: ['better-auth-setup'],
            testMatch: /smoke\/.+\.authed\.spec\.ts/,
            use: {
              ...devices['Desktop Chrome'],
              baseURL: appBaseURL,
              // Storage state also carries `__genfeed_playwright_banner=1`
              // from auth.setup.ts so ProductionDataBanner skips /system/db-mode
              // without the `__playwright_test` auth-bypass cookie.
              storageState: path.join(
                artifactsRoot,
                '.better-auth',
                'user.json',
              ),
            },
          },
        ]
      : []),
  ],

  // Reporter configuration
  // CLI `--reporter=blob` replaces this list and drops the JSON inventory the
  // full-tier summarize job needs. Keep blob here when shards run so both
  // merge-reports and executed/failed counts survive.
  reporter: [
    [
      'html',
      { open: 'never', outputFolder: path.join(artifactsRoot, 'report') },
    ],
    [
      'json',
      { outputFile: path.join(artifactsRoot, 'report', 'results.json') },
    ],
    ['junit', { outputFile: path.join(artifactsRoot, 'report', 'junit.xml') }],
    isCI ? ['github'] : ['list'],
    ...(process.env.E2E_SHARD_INDEX
      ? [['blob', { outputDir: path.join(process.cwd(), 'blob-report') }]]
      : []),
  ],
  retries: retryCount,

  // Test directory structure
  testDir: path.join(e2eRoot, 'tests'),
  testMatch: /e2e\/tests\/.+\.spec\.ts/,
  timeout: testTimeout, // Give slow dev-route compiles room to settle

  // Default test settings
  use: {
    // Action timeout
    actionTimeout: 15000,
    // Base URL for the primary frontend app under test
    baseURL: appBaseURL,
    ignoreHTTPSErrors: true,

    // Locale settings
    locale: 'en-US',

    // Navigation timeout
    navigationTimeout: 30000,

    // Geolocation (optional)
    // geolocation: { longitude: -73.935242, latitude: 40.730610 },

    // Permissions
    permissions: ['clipboard-read', 'clipboard-write'],

    // Screenshots on failure
    screenshot: 'only-on-failure',
    timezoneId: 'America/New_York',

    // Capture trace on first retry for debugging
    trace: 'on-first-retry',

    // Video recording on failure
    video: 'retain-on-failure',

    // Browser context options
    viewport: { height: 720, width: 1280 },
  },

  // Web server configuration
  // Canonical mode: Playwright starts or reuses the local servers.
  // Manual-server mode remains available via PLAYWRIGHT_SKIP_WEBSERVER=1.
  webServer: shouldSkipWebServer
    ? undefined
    : isCI
      ? [
          {
            command: appCiWebServerCommand,
            env: appPlaywrightWebServerEnv,
            reuseExistingServer: true,
            timeout: 300_000,
            url: appWebServerUrl,
          },
        ]
      : [
          {
            command: ownedDevServerCommand(appDevWebServerCommand),
            gracefulShutdown: { signal: 'SIGTERM', timeout: 30_000 },
            env: appPlaywrightWebServerEnv,
            reuseExistingServer: true,
            stderr: 'pipe',
            stdout: 'pipe',
            timeout: 300_000,
            url: appWebServerUrl,
          },
        ],
  // 2 workers in CI matches ubuntu-latest (2 vCPU). Fixtures are closure-scoped
  // per page (no shared mutable state), so intra-shard parallelism is safe. Under
  // sharding total concurrency is shardCount × 2. Serial describe blocks (e.g.
  // avatar-library.spec.ts) stay serial within their worker. Local stays auto.
  workers: isCI ? 2 : undefined,
});
