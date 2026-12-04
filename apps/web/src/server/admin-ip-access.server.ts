import 'server-only';

import { BlockList, isIP } from 'node:net';
import { isBetterAuthEnabled } from '@genfeedai/auth-client/server';
import {
  parseTrustProxy,
  type TrustProxySetting,
} from '@genfeedai/config/deployment';
import { PlatformRole } from '@genfeedai/contracts';
import type { IUser } from '@genfeedai/contracts/interfaces';
import type { AccessBootstrapState } from '@services/auth/auth.service';
import { logger } from '@services/core/logger.service';
import { headers } from 'next/headers';
import { getRequestDeployment } from './request-deployment.server';

const DIGITS_ONLY_PATTERN = /^\d+$/;

function normalizeIp(ip: string): string {
  const trimmed = ip.trim();
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

/** Express's named `trust proxy` ranges, so one `TRUST_PROXY` serves API and app. */
const NAMED_TRUST_RANGES: Record<string, string[]> = {
  linklocal: ['169.254.0.0/16', 'fe80::/10'],
  loopback: ['127.0.0.1/8', '::1/128'],
  uniquelocal: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'],
};

function ipFamily(ip: string): 'ipv4' | 'ipv6' | null {
  const version = isIP(ip);
  return version === 4 ? 'ipv4' : version === 6 ? 'ipv6' : null;
}

function buildTrustedProxyList(entries: string[]): BlockList {
  const trusted = new BlockList();

  for (const entry of entries.flatMap(
    (value) => NAMED_TRUST_RANGES[value.toLowerCase()] ?? [value],
  )) {
    const [address = '', prefix] = entry.split('/');
    const normalized = normalizeIp(address);
    const family = ipFamily(normalized);
    if (!family) {
      continue;
    }

    if (prefix === undefined) {
      trusted.addAddress(normalized, family);
    } else if (DIGITS_ONLY_PATTERN.test(prefix)) {
      trusted.addSubnet(normalized, Number(prefix), family);
    }
  }

  return trusted;
}

/**
 * Pick the client from `x-forwarded-for` the way Express does for the same
 * `trust proxy` value. Next does not append the peer that connected to it, so
 * the rightmost entry is what the nearest trusted proxy recorded.
 */
function selectForwardedClientIp(
  forwardedFor: string,
  trustProxy: TrustProxySetting,
): string {
  const hops = forwardedFor
    .split(',')
    .map(normalizeIp)
    .filter(Boolean)
    .reverse();

  if (hops.length === 0 || trustProxy === false || trustProxy === 0) {
    return '';
  }
  const furthestHop = hops[hops.length - 1] ?? '';
  if (trustProxy === true) {
    return furthestHop;
  }
  if (typeof trustProxy === 'number') {
    return hops[Math.min(trustProxy, hops.length) - 1] ?? '';
  }

  const trusted = buildTrustedProxyList(trustProxy);
  return (
    hops.find((ip) => {
      const family = ipFamily(ip);
      return !family || !trusted.check(ip, family);
    }) ?? furthestHop
  );
}

/**
 * The visitor's IP. Vercel overwrites `x-forwarded-for` / `x-real-ip`, so its
 * first entry is the client. Anywhere else the header is whatever the client
 * sent unless a proxy rewrote it, so it is honoured only when `TRUST_PROXY`
 * names that proxy; setting it asserts this port is reachable only through it.
 */
async function resolveServerRequestIp(): Promise<string> {
  const requestHeaders = await headers();
  const forwardedFor = requestHeaders.get('x-forwarded-for') ?? '';

  if (process.env.VERCEL === '1') {
    return normalizeIp(
      forwardedFor.split(',')[0] || requestHeaders.get('x-real-ip') || '',
    );
  }

  return selectForwardedClientIp(
    forwardedFor,
    parseTrustProxy(process.env.TRUST_PROXY ?? ''),
  );
}

/**
 * A super admin whose IP is not on `ADMIN_ALLOWED_IPS` is told so on the admin
 * page, and the warning names the IP they came from: that is what tells an
 * operator which address to add. It is a warning, never an application error.
 */
async function checkAdminIpForServerRequest(): Promise<{
  clientIp: string;
  isAllowed: boolean;
}> {
  const allowedIps = (process.env.ADMIN_ALLOWED_IPS || '')
    .split(',')
    .map(normalizeIp)
    .filter(Boolean);
  const clientIp = await resolveServerRequestIp();

  const isAllowed = clientIp !== '' && allowedIps.includes(clientIp);
  if (!isAllowed) {
    logger.warn(
      'Admin access refused: visitor IP is not in ADMIN_ALLOWED_IPS',
      {
        clientIp: clientIp || 'unknown',
        reportToSentry: false,
      },
    );
  }
  return { clientIp, isAllowed };
}

async function isAdminIpAllowedForServerRequest(): Promise<boolean> {
  return (await checkAdminIpForServerRequest()).isAllowed;
}

async function isLocalIdentityDeployment(): Promise<boolean> {
  return (
    (await getRequestDeployment()) === 'self-hosted' && !isBetterAuthEnabled()
  );
}

/**
 * The `isSuperAdmin` claim the API stamps into every Better Auth JWT from
 * `users.platformRole` (`definePayload` in `better-auth.factory.ts`). The token
 * comes straight from the API's `/token` endpoint with the visitor's session
 * cookie, so it is read, not verified: this only decides whether to render the
 * admin shell, and the API still enforces every admin call itself.
 */
function readTokenSuperAdminClaim(token: string): boolean {
  const payload = token.split('.')[1];
  if (!payload) {
    return false;
  }

  try {
    const claims = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    ) as { isSuperAdmin?: unknown };
    return claims.isSuperAdmin === true;
  } catch {
    return false;
  }
}

/**
 * The API judges super-admin on the caller's IP, and the server-side bootstrap
 * declares its caller unknown, so the API never grants it. Re-derive the flag
 * from the account role and the visitor's IP; the API still enforces every
 * admin call on its own. In LOCAL mode every request runs as the seeded local
 * admin, so only the visitor's IP decides.
 */
export async function resolveServerSuperAdmin(
  access: AccessBootstrapState,
  currentUser: IUser | null | undefined,
): Promise<boolean> {
  const hasSuperAdminRole =
    (await isLocalIdentityDeployment()) ||
    access.isSuperAdmin === true ||
    currentUser?.platformRole === PlatformRole.SUPERADMIN;

  return hasSuperAdminRole && (await isAdminIpAllowedForServerRequest());
}

export type ServerAdminAccess =
  | { status: 'granted' }
  /** The account is a super admin but the visitor's IP is not on the allowlist. */
  | { status: 'ip-not-allowed'; clientIp: string }
  | { status: 'not-super-admin' };

/**
 * Same decision as {@link resolveServerSuperAdmin}, from the JWT the server
 * already holds instead of a full bootstrap payload. The admin gate runs on
 * every navigation into `/admin`, so it must not pay for brands, credits and
 * paywall signals it never reads. The result says why access was refused, so
 * the page can tell an allowlist miss from a missing role.
 */
export async function resolveServerAdminAccessFromToken(
  token: string,
): Promise<ServerAdminAccess> {
  const hasSuperAdminRole =
    (await isLocalIdentityDeployment()) || readTokenSuperAdminClaim(token);

  if (!hasSuperAdminRole) {
    return { status: 'not-super-admin' };
  }

  const { clientIp, isAllowed } = await checkAdminIpForServerRequest();
  return isAllowed
    ? { status: 'granted' }
    : { status: 'ip-not-allowed', clientIp };
}
