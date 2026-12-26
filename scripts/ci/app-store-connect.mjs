import { createPrivateKey, sign } from 'node:crypto';

import config from '../../apps/mobile/app.config.js';

const API = 'https://api.appstoreconnect.apple.com';
const MAX_PAGES = 20;

// Workflow logs are public. Only these fixed sentences, counts and states may be
// shown, never names, emails, group names or what Apple answered.
export class Refusal extends Error {}

export const incomplete = () => new Refusal("Apple's answer was incomplete");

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

/** Reads App Store Connect with the workflow's key. Only ever sends GET. */
export function connect(env, request) {
  const token = createToken({
    issuerId: env.APPLE_API_ISSUER,
    key: Buffer.from(env.APPLE_API_PRIVATE_KEY_P8_BASE64 ?? '', 'base64'),
    keyId: env.APPLE_API_KEY_ID,
  });

  async function read(path) {
    try {
      const response = await request(new URL(path, API).href, {
        headers: { Authorization: `Bearer ${token}` },
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error('refused');
      return await response.json();
    } catch {
      throw new Refusal('Apple could not be reached or refused the request');
    }
  }

  /** Reads every page of a list, or refuses. */
  async function list(path) {
    const items = new Map();
    let url = new URL(path, API);
    const { pathname } = url;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const body = await read(url.href);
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

  async function findAppId() {
    const bundleId = config.expo.ios.bundleIdentifier;
    const apps = await list(
      `/v1/apps?filter[bundleId]=${bundleId}&fields[apps]=bundleId&limit=200`,
    );
    const app = apps.find((item) => item.attributes?.bundleId === bundleId);
    if (!app) throw incomplete();
    return app.id;
  }

  return { findAppId, list, read };
}
