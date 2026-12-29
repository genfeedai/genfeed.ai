import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';

import { reportTestFlightStatus } from './testflight-status.mjs';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const env = {
  APPLE_API_ISSUER: 'issuer',
  APPLE_API_KEY_ID: 'key',
  APPLE_API_PRIVATE_KEY_P8_BASE64: Buffer.from(
    privateKey.export({ format: 'pem', type: 'pkcs8' }),
  ).toString('base64'),
};
const page = (data) => ({ data, links: { self: 'self' } });
const build = (id, attributes) => ({
  attributes: {
    buildAudienceType: 'INTERNAL_ONLY',
    expired: false,
    minOsVersion: '16.4',
    processingState: 'VALID',
    uploadedDate: '2026-12-25T03:09:42-08:00',
    usesNonExemptEncryption: false,
    version: '6',
    ...attributes,
  },
  id,
});
const tester = (state, osVersion) => ({
  attributes: {
    appDevices: [{ model: 'Private phone', osVersion, platform: 'IOS' }],
    email: 'owner@private.example',
    firstName: 'Private',
    state,
  },
  id: 'tester-1',
});

async function run(answers = {}) {
  const group = {
    attributes: {
      hasAccessToAllBuilds: true,
      isInternalGroup: true,
      name: 'Private group',
    },
    id: 'group-1',
  };
  const routes = {
    '/v1/apps': page([
      { attributes: { bundleId: 'ai.genfeed.mobile' }, id: 'app-1' },
    ]),
    '/v1/apps/app-1/betaGroups': page([group]),
    '/v1/betaGroups': page([group]),
    '/v1/betaGroups/group-1/betaTesters': page([tester('INVITED', '26.2')]),
    '/v1/builds': page([
      build('old', {
        expired: true,
        uploadedDate: '2026-09-01T00:00:00Z',
        version: '5',
      }),
      build('new'),
    ]),
    '/v1/builds/new/buildBetaDetail': {
      data: { attributes: { internalBuildState: 'IN_BETA_TESTING' } },
    },
    ...answers,
  };
  const { lines, passed } = await reportTestFlightStatus(
    env,
    async (href, options) => {
      assert.equal(options.method, 'GET');
      const answer = routes[new URL(href).pathname];
      return answer instanceof Response ? answer : Response.json(answer);
    },
  );
  const log = lines.join('\n');
  assert.doesNotMatch(log, /private|owner|app-1|group-1|tester-1/i);
  return { log, passed };
}

test('the newest build and the tester states are reported without names', async () => {
  const { log, passed } = await run();
  assert.equal(passed, true, log);
  assert.match(log, /Latest of 2 builds: number 6,/);
  assert.match(log, /Processing: VALID, expired: false/);
  assert.match(log, /Internal testing: IN_BETA_TESTING/);
  assert.match(log, /Export compliance answered: true/);
  assert.match(log, /Internal groups: 1, receiving every build: 1/);
  assert.match(log, /Internal testers: 1 INVITED/);
  assert.match(log, /Known iOS devices: 1, new enough for this build: 1/);
});

test('a phone below the minimum iOS version is not counted as new enough', async () => {
  const { log } = await run({
    '/v1/betaGroups/group-1/betaTesters': page([tester('INSTALLED', '9.3')]),
  });
  assert.match(log, /Known iOS devices: 1, new enough for this build: 0/);
});

test('an unanswered export compliance question is visible', async () => {
  const { log } = await run({
    '/v1/builds': page([build('new', { usesNonExemptEncryption: null })]),
  });
  assert.match(log, /Export compliance answered: false/);
});

test('unexpected text from Apple never reaches the log', async () => {
  const { log, passed } = await run({
    '/v1/betaGroups/group-1/betaTesters': page([tester('Private', 'Private')]),
    '/v1/builds': page([
      build('new', { processingState: 'Private error', version: 'Private' }),
    ]),
  });
  assert.equal(passed, true);
  assert.match(log, /number not reported/);
  assert.match(log, /Internal testers: 1 not reported/);
});

test('a failed or partial answer fails the run', async () => {
  for (const answer of [
    Response.json(page([]), { status: 403 }),
    new Response('Private'),
    { data: [] },
    page([{ id: 'new' }]),
  ]) {
    const { log, passed } = await run({ '/v1/builds': answer });
    assert.equal(passed, false);
    assert.match(log, /^::error::TestFlight status: Apple/);
  }
});
