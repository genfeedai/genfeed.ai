import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  auditBrowserStoreBundle,
  prepareBrowserStoreManifest,
  prepareMobileConfig,
  validateBrowserRelease,
} from './delivery-readiness.mjs';

const chromeKeys = JSON.stringify({
  chrome: {
    clientId: 'fixture-client',
    clientSecret: 'fixture-value',
    refreshToken: 'fixture-value',
    extId: 'a'.repeat(32),
  },
});

test('browser validation needs no store credentials; submissions require a matching release tag', () => {
  assert.doesNotThrow(() =>
    validateBrowserRelease({
      version: '1.2.3',
      ref: 'refs/heads/master',
      submit: false,
    }),
  );
  assert.throws(
    () =>
      validateBrowserRelease({
        version: '1.2.3',
        ref: 'refs/heads/master',
        submit: true,
        keys: chromeKeys,
      }),
    /release tag/,
  );
  assert.throws(
    () =>
      validateBrowserRelease({
        version: '1.2.3',
        ref: 'refs/tags/extension-browser-v1.2.4',
        submit: false,
      }),
    /version/,
  );
  assert.doesNotThrow(() =>
    validateBrowserRelease({
      version: '1.2.3',
      ref: 'refs/tags/extension-browser-v1.2.3',
      submit: true,
      keys: chromeKeys,
    }),
  );
});

test('browser submission rejects malformed or incomplete credentials without exposing them', () => {
  const args = {
    version: '1.2.3',
    ref: 'refs/tags/extension-browser-v1.2.3',
    submit: true,
  };
  for (const keys of [
    '',
    'sensitive-invalid-json',
    '{}',
    '{"chrome":{}}',
    '{"chrome":[],"firefox":{}}',
  ]) {
    assert.throws(
      () => validateBrowserRelease({ ...args, keys }),
      (error) =>
        /EXTENSION_SUBMIT_KEYS/.test(error.message) &&
        !error.message.includes('sensitive-invalid-json'),
    );
  }
});

test('mobile validation is independent of Expo; remote builds require token and project linkage', () => {
  const config = {
    expo: {
      version: '1.2.3',
      ios: { bundleIdentifier: 'ai.genfeed.mobile' },
      android: { package: 'ai.genfeed.mobile' },
    },
  };
  const args = {
    config,
    version: '1.2.3',
    ref: 'refs/heads/master',
    build: false,
  };
  assert.deepEqual(prepareMobileConfig(args), config);
  for (const projectId of [
    '',
    'your-project-id',
    '00000000-0000-0000-0000-000000000000',
  ]) {
    assert.throws(
      () =>
        prepareMobileConfig({
          ...args,
          build: true,
          token: 'fixture-value',
          projectId,
        }),
      /EXPO_PROJECT_ID/,
    );
  }
  assert.throws(
    () =>
      prepareMobileConfig({
        ...args,
        build: true,
        projectId: '12345678-1234-4123-8123-123456789abc',
      }),
    /EXPO_TOKEN/,
  );
  const result = prepareMobileConfig({
    ...args,
    build: true,
    token: 'fixture-value',
    projectId: '12345678-1234-4123-8123-123456789abc',
  });
  assert.equal(
    result.expo.extra.eas.projectId,
    '12345678-1234-4123-8123-123456789abc',
  );
  assert.equal(config.expo.extra, undefined, 'do not mutate the source config');
});

test('mobile tags must agree with both app and package versions', () => {
  const args = {
    config: { expo: { version: '1.2.3' } },
    version: '1.2.3',
    build: false,
  };
  assert.throws(
    () => prepareMobileConfig({ ...args, ref: 'refs/tags/mobile-v1.2.4' }),
    /version/,
  );
  assert.throws(
    () =>
      prepareMobileConfig({
        ...args,
        version: '1.2.4',
        ref: 'refs/heads/master',
      }),
    /version/,
  );
});

test('browser store manifest drops the development key and localhost hosts only', () => {
  const manifest = {
    key: 'dev-key',
    permissions: ['storage'],
    host_permissions: [
      'https://*.genfeed.localhost/*',
      'http://genfeed.localhost/*',
      'https://app.genfeed.ai/*',
      'https://*.x.com/*',
    ],
  };
  const result = prepareBrowserStoreManifest(manifest);
  assert.equal('key' in result, false);
  assert.deepEqual(result.host_permissions, [
    'https://app.genfeed.ai/*',
    'https://*.x.com/*',
  ]);
  assert.deepEqual(result.permissions, ['storage']);
  assert.equal(manifest.key, 'dev-key');
});

function storeFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'browser-store-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'assets'));
  return root;
}

test('store bundles allow packaged scripts, API calls and Sentry ingestion', (t) => {
  const root = storeFixture(t);
  writeFileSync(
    join(root, 'popup.html'),
    '<script src="assets/popup.js"></script>',
  );
  writeFileSync(
    join(root, 'assets/popup.js'),
    'fetch("https://api.genfeed.ai"); fetch("https://o1.ingest.sentry.io/api/1/envelope/")',
  );
  assert.doesNotThrow(() => auditBrowserStoreBundle(root));
});

for (const [file, content] of [
  ['worker.js', 'const base="https://browser.sentry-cdn.com"'],
  ['loader.mjs', 'import("https://cdn.jsdelivr.net/npm/example")'],
  ['manifest.json', '{"path":"https://unpkg.com/example"}'],
  ['popup.html', '<script src="https://cdnjs.cloudflare.com/lib.js"></script>'],
  ['page.html', "<SCRIPT defer SRC = 'http://example.org/run.js'></SCRIPT>"],
  [
    'template.js',
    JSON.stringify('<script src="https://example.org/run.js"></script>'),
  ],
  ['panel.html', '<script src=//example.org/run.js></script>'],
]) {
  test(`rejects remote scripts in nested ${file}`, (t) => {
    const root = storeFixture(t);
    writeFileSync(join(root, 'assets', file), content);
    assert.throws(
      () => auditBrowserStoreBundle(root),
      (error) => error.message.includes(join('assets', file)),
    );
  });
}

test('TestFlight rejects unhealthy or incomplete production deployments without generating an image', async () => {
  const { verifyProductionApi } = await import('./mobile-production.mjs');
  const ready = { service: 'api', status: 'ready' };
  const post = { post: { responses: { 201: {} } } };
  const published = {
    paths: {
      '/v1/auth/bootstrap': { get: { responses: { 200: {} } } },
      '/v1/agent/threads/turns': post,
      '/v1/images': post,
      '/v1/videos': post,
      '/v1/posts': post,
    },
  };
  const api = (health, spec) => async (url, options) => {
    assert.equal(options.method, undefined);
    return Response.json(url.endsWith('/health/ready') ? health : spec);
  };
  await assert.rejects(verifyProductionApi(api({}, published)), /not ready/);
  await assert.rejects(verifyProductionApi(api(ready, {})), /missing/);
  await verifyProductionApi(api(ready, published), false);
  await assert.rejects(
    verifyProductionApi(api(ready, published), true),
    /guest-images/,
  );
  published.paths['/v1/public/guest-images'] = post;
  await verifyProductionApi(api(ready, published), true);
  delete published.paths['/v1/videos'];
  await assert.rejects(
    verifyProductionApi(api(ready, published), false),
    /videos/,
  );
});

test('only the single matching finished iOS store build can be submitted', async () => {
  const { submissionId } = await import('./mobile-production.mjs');
  const build = {
    id: '12345678-1234-4123-8123-123456789abc',
    status: 'FINISHED',
    platform: 'IOS',
    distribution: 'STORE',
    buildProfile: 'production',
    appIdentifier: 'ai.genfeed.mobile',
    app: { id: 'project' },
    gitCommitHash: 'commit',
  };
  const select = (builds) => submissionId(builds, 'project', 'commit');
  assert.equal(select([build]), build.id);
  for (const invalid of [
    [],
    [build, build],
    [null],
    ...Object.keys(build).map((key) => [{ ...build, [key]: 'wrong' }]),
  ])
    assert.throws(() => select(invalid), /Expected exactly one/);
});
