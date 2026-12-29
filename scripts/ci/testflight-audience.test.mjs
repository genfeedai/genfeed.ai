import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import test from 'node:test';

import { reportTestFlightAudience } from './testflight-audience.mjs';

const { privateKey, publicKey } = generateKeyPairSync('ec', {
  namedCurve: 'P-256',
});
const env = {
  APPLE_API_ISSUER: 'issuer',
  APPLE_API_KEY_ID: 'key',
  APPLE_API_PRIVATE_KEY_P8_BASE64: Buffer.from(
    privateKey.export({ format: 'pem', type: 'pkcs8' }),
  ).toString('base64'),
  EXPECTED_TESTERS: '1',
};
const API = 'https://api.appstoreconnect.apple.com';
const APPS = '/v1/apps';
const GROUPS = '/v1/apps/app-1/betaGroups';
const MEMBERS = '/v1/betaGroups/internal/betaTesters';
const TESTERS = '/v1/betaTesters';

const page = (data, extra = {}) => ({ data, links: { self: API }, ...extra });
const tester = (id) => ({
  attributes: { email: `${id}@private.example`, firstName: 'Private' },
  id,
});
const group = (id, isInternalGroup, publicLinkEnabled = null) => ({
  attributes: { isInternalGroup, name: 'Private group', publicLinkEnabled },
  id,
});

/** Runs the check against a fake Apple. A function answers per request URL. */
async function run(answers = {}, overrides = {}) {
  const routes = {
    [APPS]: page([
      { attributes: { bundleId: 'ai.genfeed.mobile' }, id: 'app-1' },
    ]),
    [GROUPS]: page([group('internal', true)]),
    [MEMBERS]: page([tester('owner')]),
    [TESTERS]: page([tester('owner')]),
    ...answers,
  };
  const requests = [];
  const result = await reportTestFlightAudience(
    { ...env, ...overrides },
    async (href, options) => {
      const url = new URL(href);
      requests.push({ options, url });
      const answer = routes[url.pathname];
      const body = typeof answer === 'function' ? answer(url) : answer;
      return body instanceof Response ? body : Response.json(body);
    },
  );
  assert.doesNotMatch(result.line, /private|owner|app-1|\n/i);
  return { ...result, requests };
}

async function refuses(answers, reason) {
  const { line, passed } = await run(answers);
  assert.equal(passed, false);
  assert.match(line, /^::error::TestFlight audience: refused\. /);
  assert.match(line, reason);
}

test('one internal tester passes, using only signed reads of Apple', async () => {
  const { line, passed, requests } = await run();
  assert.equal(passed, true, line);
  assert.match(line, /internal testers 1 \(expected 1\)/);
  assert.equal(requests.length, 4);
  for (const { options, url } of requests) {
    assert.equal(url.origin, API);
    assert.equal(options.method, 'GET');
    assert.equal(options.body, undefined);
    assert.equal(options.redirect, 'error');
    const [header, claims, signature] = options.headers.Authorization.replace(
      'Bearer ',
      '',
    ).split('.');
    assert.ok(
      verify(
        'sha256',
        Buffer.from(`${header}.${claims}`),
        { dsaEncoding: 'ieee-p1363', key: publicKey },
        Buffer.from(signature, 'base64url'),
      ),
    );
  }
});

test('any other number of testers stops the upload', async () => {
  const two = page([tester('owner'), tester('second')]);
  await refuses({ [MEMBERS]: two, [TESTERS]: two }, /internal testers 2 /);
  await refuses({ [TESTERS]: two }, /testers outside internal groups 1/);
  await refuses({ [MEMBERS]: page([]) }, /internal testers 0 /);
  const deliberate = await run(
    { [MEMBERS]: two, [TESTERS]: two },
    { EXPECTED_TESTERS: '2' },
  );
  assert.equal(deliberate.passed, true);
});

test('the same tester in two internal groups counts once', async () => {
  const { passed } = await run({
    [GROUPS]: page([group('internal', true), group('other', true)]),
    '/v1/betaGroups/other/betaTesters': page([tester('owner')]),
  });
  assert.equal(passed, true);
});

test('an external group or a public link stops the upload', async () => {
  await refuses(
    {
      [GROUPS]: page([group('internal', true), group('outside', false, false)]),
    },
    /external groups 1, public links 0/,
  );
  await refuses(
    { [GROUPS]: page([group('internal', true, true)]) },
    /external groups 0, public links 1/,
  );
});

test('a tester on a later page is counted', async () => {
  const paged = (url) =>
    url.searchParams.has('cursor')
      ? page([tester('second')])
      : page([tester('owner')], {
          links: { next: `${API}${MEMBERS}?cursor=2`, self: API },
        });
  await refuses({ [MEMBERS]: paged }, /internal testers 2 /);
});

test('a failed answer from Apple stops the upload', async () => {
  const failures = [
    () => {
      throw new Error('Private group');
    },
    () => new Response('Private group'),
    ...[401, 403, 429, 500].map(
      (status) => () => Response.json(page([]), { status }),
    ),
  ];
  for (const path of [APPS, GROUPS, MEMBERS, TESTERS])
    for (const failure of failures)
      await refuses({ [path]: failure }, /could not be reached or refused/);
});

test('a partial answer from Apple stops the upload', async () => {
  for (const path of [APPS, GROUPS, MEMBERS, TESTERS])
    for (const partial of [
      null,
      {},
      { data: [] },
      { links: { self: API } },
      page([{}]),
      page([], { meta: { paging: { total: 1 } } }),
      page([], { links: { next: 'not a url', self: API } }),
      page([], { links: { next: 'https://private.example/', self: API } }),
      page([], { links: { next: `${API}${path}?cursor=again`, self: API } }),
    ])
      await refuses({ [path]: () => Response.json(partial) }, /incomplete/);
  await refuses({ [APPS]: page([]) }, /incomplete/);
  for (const attributes of [undefined, {}, { isInternalGroup: true }])
    await refuses(
      { [GROUPS]: page([{ attributes, id: 'internal' }]) },
      /incomplete/,
    );
});

test('a bad key or tester count stops the upload before Apple is asked', async () => {
  for (const overrides of [
    { APPLE_API_PRIVATE_KEY_P8_BASE64: undefined },
    { APPLE_API_PRIVATE_KEY_P8_BASE64: 'cHJpdmF0ZQ==' },
    { EXPECTED_TESTERS: undefined },
    { EXPECTED_TESTERS: '' },
    { EXPECTED_TESTERS: '0' },
    { EXPECTED_TESTERS: '1.5' },
  ]) {
    const { passed, requests } = await run({}, overrides);
    assert.equal(passed, false);
    assert.equal(requests.length, 0);
  }
});
