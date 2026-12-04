#!/usr/bin/env node
/**
 * Launcher for the provider-twin Playwright project (#12045).
 *
 * Starts the twins, then the API and workers with the proxy variables and the
 * test CA, then the web app, then runs `playwright-twins.config.ts` and stops
 * everything. This file is the only place that sets those variables, so the
 * application code carries no twin flag.
 *
 * Needs Postgres (migrated) and Redis reachable at DATABASE_URL and REDIS_URL,
 * and the compiled `@genfeedai/api`, `@genfeedai/workers` and `@genfeedai/web`.
 * `.github/workflows/e2e-twins.yml` builds and provisions all of it.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, openSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { cloudModeEnvironment } from './cloud-mode-environment.mjs';

const CONTROL_PORT = 4711;
const PROXY_PORT = 4712;
const API_PORT = 3010;
const WORKERS_PORT = 3011;
const FILES_PORT = 3021;
const WEB_PORT = 3000;

const root = process.cwd();
const logDirectory = path.join(root, 'playwright', 'artifacts', 'twins');
const controlUrl = `http://127.0.0.1:${CONTROL_PORT}/__twins`;
const apiOrigin = `http://127.0.0.1:${API_PORT}`;
// The browser must reach the API on the host name it reaches the app on, or the
// session cookie is set for one host and sent to another.
const browserApiEndpoint = `http://localhost:${API_PORT}/v1`;
const EXPORT_LINE = /^export ([A-Za-z0-9_]+)=(".*")$/gmu;

const children = [];
let isCancelled = false;

function start(name, command, args, env, { isInherited = false } = {}) {
  mkdirSync(logDirectory, { recursive: true });
  const log = openSync(path.join(logDirectory, `${name}.log`), 'a');
  const child = spawn(command, args, {
    cwd: root,
    env,
    stdio: isInherited ? 'inherit' : ['ignore', log, log],
  });
  child.once('error', (error) => {
    console.error(`[twins-e2e] ${name} failed to start: ${error.message}`);
  });
  children.push({ child, name });
  return child;
}

async function waitFor(name, url, { acceptAnyStatus = false } = {}) {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    if (isCancelled) {
      throw new Error('Stopped before the stack was ready.');
    }
    const exited = children.find(
      (entry) => entry.name === name && entry.child.exitCode !== null,
    );
    if (exited) {
      throw new Error(`${name} exited with code ${exited.child.exitCode}.`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (acceptAnyStatus || response.ok) {
        console.log(`[twins-e2e] ${name} is ready`);
        return;
      }
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(`${name} was not ready within 180 seconds (${url}).`);
}

function parseExports(output) {
  const env = {};
  for (const match of output.matchAll(EXPORT_LINE)) {
    env[match[1]] = JSON.parse(match[2]);
  }
  return env;
}

async function startTwins() {
  start(
    'twins',
    'node',
    [
      'packages/twins/dist/cli.entrypoint.js',
      '--api-origin',
      apiOrigin,
      '--control-port',
      String(CONTROL_PORT),
      '--proxy-port',
      String(PROXY_PORT),
    ],
    process.env,
  );
  await waitFor('twins', `${controlUrl}/health`);
  return parseExports(
    readFileSync(path.join(logDirectory, 'twins.log'), 'utf8'),
  );
}

function stopAll() {
  for (const { child } of children.reverse()) {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
    }
  }
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const redisUrl = process.env.REDIS_URL;
  if (!databaseUrl || !redisUrl) {
    throw new Error('Set DATABASE_URL and REDIS_URL before running the twins.');
  }
  const authSecret =
    process.env.BETTER_AUTH_SECRET || 'twins-hermetic-better-auth-secret';

  const twinEnvironment = await startTwins();
  if (
    !twinEnvironment.HTTPS_PROXY ||
    !twinEnvironment.NODE_EXTRA_CA_CERTS ||
    !twinEnvironment.STRIPE_WEBHOOK_SIGNING_SECRET ||
    !twinEnvironment.GENFEEDAI_CDN_URL ||
    !twinEnvironment.AWS_ENDPOINT_URL_S3
  ) {
    throw new Error('The twins did not print their proxy environment.');
  }

  const serverEnvironment = {
    ...process.env,
    ...cloudModeEnvironment({
      apiOrigin,
      appOrigin: `http://localhost:${WEB_PORT}`,
    }),
    ...twinEnvironment,
    BETTER_AUTH_SECRET: authSecret,
    DATABASE_URL: databaseUrl,
    // Organization billing (plans, checkout, credits) is live only in Cloud mode.
    GENFEED_CLOUD: '1',
    NODE_ENV: 'test',
    REDIS_URL: redisUrl,
  };

  // The agent needs the model catalog; a fresh database has none.
  const catalog = start(
    'reference-data',
    'node',
    [
      '--max-old-space-size=8192',
      '--expose-gc',
      'apps/server/dist/apps/api-reference-data-sync/main',
      '--live',
    ],
    { ...serverEnvironment, PORT: String(API_PORT) },
  );
  const catalogExit = await new Promise((resolve) => {
    catalog.once('exit', (code) => resolve(code ?? 1));
  });
  if (catalogExit !== 0) {
    throw new Error(`reference-data sync exited with code ${catalogExit}.`);
  }

  start('api', 'node', ['apps/server/dist/apps/api/main.js'], {
    ...serverEnvironment,
    PORT: String(API_PORT),
  });
  await waitFor('api', `${apiOrigin}/v1/health`);

  // Image and video results go through the files service, which stores them in
  // the storage twin.
  // The video renderer is an external of the bundle and is installed beside
  // the service, so the bundle needs the path to find it.
  start('files', 'node', ['apps/server/dist/apps/files/main.js'], {
    ...serverEnvironment,
    NODE_PATH: path.join(root, 'apps', 'server', 'files', 'node_modules'),
    PORT: String(FILES_PORT),
  });
  await waitFor('files', `http://127.0.0.1:${FILES_PORT}/v1/health`);

  start('workers', 'node', ['apps/server/dist/apps/workers/main.js'], {
    ...serverEnvironment,
    PORT: String(WORKERS_PORT),
  });
  await waitFor('workers', `http://127.0.0.1:${WORKERS_PORT}/`, {
    acceptAnyStatus: true,
  });

  // The web server and the browser reach the API on loopback; they never go
  // through the twins, so they get no proxy variables.
  start(
    'web',
    'bun',
    ['run', '--cwd', 'apps/web', 'start', '--', '--hostname', '::'],
    {
      ...process.env,
      BETTER_AUTH_SECRET: authSecret,
      NEXT_PUBLIC_API_ENDPOINT: browserApiEndpoint,
      NEXT_PUBLIC_APPS_APP_ENDPOINT: `http://localhost:${WEB_PORT}`,
      NEXT_PUBLIC_BETTER_AUTH_ENABLED: 'true',
      NEXT_PUBLIC_PLAYWRIGHT_TEST: 'false',
      PORT: String(WEB_PORT),
    },
  );
  await waitFor('web', `http://localhost:${WEB_PORT}/playwright-ready`);

  const playwright = start(
    'playwright',
    'bunx',
    [
      'playwright',
      'test',
      '--config=playwright/configs/playwright-twins.config.ts',
      ...process.argv.slice(2),
    ],
    {
      ...process.env,
      APP_BASE_URL: `http://localhost:${WEB_PORT}`,
      E2E_API_ENDPOINT: browserApiEndpoint,
      TWINS_CONTROL_URL: controlUrl,
      TWINS_PROXY_URL: twinEnvironment.HTTPS_PROXY,
    },
    { isInherited: true },
  );
  return await new Promise((resolve, reject) => {
    playwright.once('error', reject);
    playwright.once('exit', (code) => resolve(isCancelled ? 1 : (code ?? 1)));
  });
}

function cancel() {
  isCancelled = true;
  stopAll();
}

process.once('SIGINT', cancel);
process.once('SIGTERM', cancel);

let exitCode = 1;
try {
  exitCode = await main();
} catch (error) {
  console.error(
    `[twins-e2e] ${error instanceof Error ? error.message : error}`,
  );
} finally {
  stopAll();
}
process.exit(exitCode);
