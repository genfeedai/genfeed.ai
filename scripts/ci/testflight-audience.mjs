import { createPrivateKey, sign } from 'node:crypto';
import { pathToFileURL } from 'node:url';

import config from '../../apps/mobile/app.config.js';

const API = 'https://api.appstoreconnect.apple.com';
const MAX_PAGES = 20;
const POSITIVE_INTEGER = /^[1-9]\d*$/;

// Workflow logs are public. Only these fixed sentences and counts may be shown,
// never names, emails, group names or what Apple answered.
class Refusal extends Error {}

const incomplete = () => new Refusal("Apple's answer was incomplete");

function createToken({ issuerId, key, keyId }) {
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const issuedAt = Math.floor(Date.now() / 1000);
  const header = encode({ alg: 'ES256', kid: keyId, typ: 'JWT' });
  const claims = encode({
    aud: 'appstoreconnect-v1',
    exp: issuedAt + 300,
    iat: issuedAt,
    iss: issuerId,
  });
  const signature = sign('sha256', Buffer.from(`${header}.${claims}`), {
    dsaEncoding: 'ieee-p1363',
    key: createPrivateKey(key),
  });
  return `${header}.${claims}.${signature.toString('base64url')}`;
}

/** Reads every page of an Apple list, or refuses. Only ever sends GET. */
async function list(path, token, request) {
  const items = new Map();
  let url = new URL(path, API);
  const { pathname } = url;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    let body;
    try {
      const response = await request(url.href, {
        headers: { Authorization: `Bearer ${token}` },
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error('refused');
      body = await response.json();
    } catch {
      throw new Refusal('Apple could not be reached or refused the request');
    }
    if (!Array.isArray(body?.data) || !body.links?.self) throw incomplete();
    for (const item of body.data) {
      if (typeof item?.id !== 'string' || !item.id) throw incomplete();
      items.set(item.id, item);
    }
    if (!body.links.next) {
      const total = body.meta?.paging?.total;
      if (total !== undefined && total !== items.size) throw incomplete();
      return [...items.values()];
    }
    url = URL.parse(body.links.next);
    // The token must not follow a link anywhere else.
    if (url?.origin !== API || url.pathname !== pathname) throw incomplete();
  }
  throw incomplete();
}

/** Refuses unless a new build reaches exactly the expected internal testers. */
async function verifyTestFlightAudience({
  bundleId,
  expectedTesters,
  request,
  token,
}) {
  const apps = await list(
    `/v1/apps?filter[bundleId]=${bundleId}&fields[apps]=bundleId&limit=200`,
    token,
    request,
  );
  const app = apps.find((item) => item.attributes?.bundleId === bundleId);
  if (!app) throw incomplete();

  const groups = await list(
    `/v1/apps/${app.id}/betaGroups?fields[betaGroups]=isInternalGroup,publicLinkEnabled&limit=200`,
    token,
    request,
  );
  for (const { attributes } of groups) {
    // Apple reports null, not false, for the public link of an internal group.
    if (
      typeof attributes?.isInternalGroup !== 'boolean' ||
      (attributes.publicLinkEnabled !== null &&
        typeof attributes.publicLinkEnabled !== 'boolean')
    )
      throw incomplete();
  }

  const internal = new Set();
  for (const group of groups) {
    if (!group.attributes.isInternalGroup) continue;
    const members = await list(
      `/v1/betaGroups/${group.id}/betaTesters?fields[betaTesters]=inviteType&limit=200`,
      token,
      request,
    );
    for (const member of members) internal.add(member.id);
  }
  const everyone = await list(
    `/v1/betaTesters?filter[apps]=${app.id}&fields[betaTesters]=inviteType&limit=200`,
    token,
    request,
  );

  const others = everyone.filter((tester) => !internal.has(tester.id)).length;
  const external = groups.filter(
    (group) => !group.attributes.isInternalGroup,
  ).length;
  const links = groups.filter(
    (group) => group.attributes.publicLinkEnabled,
  ).length;
  const summary = `internal testers ${internal.size} (expected ${expectedTesters}), testers outside internal groups ${others}, external groups ${external}, public links ${links}`;
  if (internal.size !== expectedTesters || others || external || links)
    throw new Refusal(summary);
  return summary;
}

/** Runs the check and returns the only line that may be logged. */
export async function reportTestFlightAudience(env, request = fetch) {
  try {
    if (!POSITIVE_INTEGER.test(env.EXPECTED_TESTERS ?? ''))
      throw new Refusal('The expected number of testers must be 1 or more');
    const summary = await verifyTestFlightAudience({
      bundleId: config.expo.ios.bundleIdentifier,
      expectedTesters: Number(env.EXPECTED_TESTERS),
      request,
      token: createToken({
        issuerId: env.APPLE_API_ISSUER,
        key: Buffer.from(env.APPLE_API_PRIVATE_KEY_P8_BASE64 ?? '', 'base64'),
        keyId: env.APPLE_API_KEY_ID,
      }),
    });
    return { line: `TestFlight audience: pass. ${summary}`, passed: true };
  } catch (error) {
    const reason =
      error instanceof Refusal ? error.message : 'The check could not run';
    return {
      line: `::error::TestFlight audience: refused. ${reason}`,
      passed: false,
    };
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { line, passed } = await reportTestFlightAudience(process.env);
  console.log(line);
  if (!passed) process.exitCode = 1;
}
