import { randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { isBetterAuthEnabled } from '@genfeedai/auth-client/server';
import { Traced } from '@libs/tracing/traced';
import {
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  type CookieAttributes,
  parseSetCookieHeader,
  splitSetCookieHeader,
} from 'better-auth/cookies';
import { fromNodeHeaders, toNodeHandler } from 'better-auth/node';
import type { RequestHandler } from 'express';
import {
  type CryptoKey,
  decodeProtectedHeader,
  importJWK,
  type JWK,
  jwtVerify,
} from 'jose';
import {
  BETTER_AUTH_BASE_PATH,
  BETTER_AUTH_INSTANCE,
} from './better-auth.constants';
import type { BetterAuthInstance } from './better-auth.factory';
import type {
  IBetterAuthJwtClaims,
  IDesktopSessionCookie,
  IDesktopSessionCookieResult,
} from './better-auth.types';

interface CachedClaims {
  claims: IBetterAuthJwtClaims;
  expiresAtMs: number;
}

interface CachedJwksKey {
  expiresAtMs: number;
  key: CryptoKey | Uint8Array;
}

interface DesktopSessionEndpointResponse {
  expiresAt: Date | string;
  token: string;
}

interface IJwksPublicKey {
  alg?: string;
  kid?: string;
}

interface IJwksResponse {
  keys?: IJwksPublicKey[];
}

function resolveDesktopSessionCookieExpiresAt(
  attributes: CookieAttributes,
  fallback: Date | string,
): string {
  if (
    attributes.expires instanceof Date &&
    !Number.isNaN(attributes.expires.getTime())
  ) {
    return attributes.expires.toISOString();
  }

  const maxAge = attributes['max-age'];
  if (typeof maxAge === 'number' && Number.isFinite(maxAge)) {
    return new Date(Date.now() + maxAge * 1_000).toISOString();
  }

  const fallbackDate = fallback instanceof Date ? fallback : new Date(fallback);
  if (Number.isNaN(fallbackDate.getTime())) {
    throw new Error('Better Auth returned an invalid session expiry');
  }
  return fallbackDate.toISOString();
}

export function parseDesktopSessionCookie(
  headers: Headers,
  session: DesktopSessionEndpointResponse,
): IDesktopSessionCookie {
  const setCookieHeaders = splitSetCookieHeader(
    headers.get('set-cookie') ?? '',
  );

  for (const setCookieHeader of setCookieHeaders) {
    for (const [cookieName, attributes] of parseSetCookieHeader(
      setCookieHeader,
    )) {
      if (!attributes.value.startsWith(`${session.token}.`)) {
        continue;
      }

      return {
        cookieName,
        cookieValue: attributes.value,
        expiresAt: resolveDesktopSessionCookieExpiresAt(
          attributes,
          session.expiresAt,
        ),
        httpOnly: attributes.httponly ?? false,
        path: attributes.path ?? '/',
        sameSite: attributes.samesite ?? 'lax',
        secure: attributes.secure ?? false,
      };
    }
  }

  throw new Error('Better Auth did not emit a signed desktop session cookie');
}

// Verified-claims memoization: signature verification reads the JWKS table on
// every call, so repeat requests with the same bearer token each cost a DB
// round-trip plus crypto. Claims are immutable for a given token, so caching
// until min(60s, token exp) changes nothing semantically — verifyJWT never
// checks revocation, only signature + expiry.
const CLAIMS_CACHE_TTL_MS = 60_000;
const CLAIMS_CACHE_MAX_ENTRIES = 5_000;
const JWKS_KEY_CACHE_TTL_MS = 5 * 60_000;

/**
 * Thin wrapper around the constructed Better Auth instance (epic #735).
 *
 * Owns the node handler (mounted in `main.ts`) and in-process JWT verification
 * used by the Passport strategy. When the flag is off the injected instance is
 * `null` and every accessor degrades safely.
 */
@Traced()
@Injectable()
export class BetterAuthService {
  readonly basePath = BETTER_AUTH_BASE_PATH;
  private readonly handler: RequestHandler | null;
  private readonly claimsCache = new Map<string, CachedClaims>();
  private readonly jwksKeyCache = new Map<string, CachedJwksKey>();

  constructor(
    @Inject(BETTER_AUTH_INSTANCE)
    private readonly instance: BetterAuthInstance | null,
  ) {
    this.handler = this.instance
      ? (toNodeHandler(this.instance) as unknown as RequestHandler)
      : null;
  }

  /** True only when the flag is on AND the instance was constructed. */
  get isEnabled(): boolean {
    return isBetterAuthEnabled() && this.instance !== null;
  }

  /** Express handler serving `${basePath}/*` (sign-in, magic-link, jwks, …). */
  get nodeHandler(): RequestHandler {
    if (!this.handler) {
      throw new Error('Better Auth handler requested while disabled');
    }
    return this.handler;
  }

  /**
   * The user signed in with the request's session cookie, read from the session
   * store. Public routes use it because the global guards leave `request.user`
   * unset on them. An impersonated session is not the user's own sign-in, so it
   * reads as signed out.
   */
  async readSessionUserId(
    headers: IncomingHttpHeaders,
  ): Promise<string | null> {
    if (!this.instance) {
      return null;
    }
    const result = await this.instance.api.getSession({
      headers: fromNodeHeaders(headers),
      query: { disableCookieCache: true, disableRefresh: true },
    });
    if (
      !result ||
      ('impersonatedBy' in result.session && result.session.impersonatedBy)
    ) {
      return null;
    }
    return result.user.id;
  }

  /**
   * Emails a one-time sign-in link to an address. Better Auth creates the
   * account when the link is followed and none exists, so the address is
   * proven by the click. Nothing is returned that could sign anyone in.
   */
  async requestMagicLink(input: {
    callbackURL: string;
    email: string;
  }): Promise<void> {
    if (!this.instance) {
      throw new Error('Better Auth magic link requested while disabled');
    }
    await this.instance.api.signInMagicLink({
      body: { callbackURL: input.callbackURL, email: input.email },
      headers: new Headers(),
    });
  }

  /** Mint the exact Better Auth cookie the desktop shell or phone must hold. */
  async createDesktopSessionCookie(
    userId: string,
    device?: { ipAddress?: string; userAgent: string },
  ): Promise<IDesktopSessionCookieResult | null> {
    if (!this.instance) {
      return null;
    }

    const result = await this.instance.api.createDesktopSession({
      body: { device, userId },
      returnHeaders: true,
    });

    return {
      cookie: parseDesktopSessionCookie(result.headers, result.response),
      sessionId: result.response.sessionId,
      token: result.response.token,
    };
  }

  /** Revoke a just-issued desktop session during compensating cleanup. */
  async revokeDesktopSession(token: string): Promise<void> {
    if (!this.instance) {
      return;
    }

    await this.instance.api.revokeDesktopSession({ body: { token } });
  }

  /**
   * Sign a short-lived token the API presents to another service as itself.
   * It uses the same signing key as user tokens, so the receiving service
   * verifies it against this API's JWKS, but it names its own audience and
   * scope and is never a user's identity.
   */
  async signServiceToken(claims: {
    audience: string;
    lifetimeSeconds: number;
    scope: string;
    subject: string;
  }): Promise<string> {
    if (!this.instance) {
      throw new ServiceUnavailableException('Service tokens are unavailable');
    }

    const issuedAt = Math.floor(Date.now() / 1_000);
    const { token } = await this.instance.api.signJWT({
      body: {
        payload: {
          aud: claims.audience,
          exp: issuedAt + claims.lifetimeSeconds,
          iat: issuedAt,
          jti: randomUUID(),
          scope: claims.scope,
          sub: claims.subject,
        },
      },
    });
    return token;
  }

  /**
   * Verify a Better Auth-issued JWT in-process (the API is the issuer) and
   * return its claims. Throws `UnauthorizedException` on any invalid token.
   */
  async verifyToken(token: string): Promise<IBetterAuthJwtClaims> {
    if (!this.instance) {
      throw new UnauthorizedException('Better Auth is not enabled');
    }

    const cached = this.claimsCache.get(token);
    if (cached && cached.expiresAtMs > Date.now()) {
      return cached.claims;
    }
    if (cached) {
      this.claimsCache.delete(token);
    }

    let payload: Record<string, unknown> | null;
    try {
      const result = await this.instance.api.verifyJWT({ body: { token } });
      payload = readVerifyJwtPayload(result);
    } catch {
      payload = null;
    }

    if (!payload || typeof payload.sub !== 'string') {
      payload = await this.verifyTokenAgainstJwks(token);
    }

    if (!payload || typeof payload.sub !== 'string') {
      throw new UnauthorizedException('Invalid token');
    }

    const claims = payload as unknown as IBetterAuthJwtClaims;
    this.cacheClaims(token, claims);
    return claims;
  }

  private cacheClaims(token: string, claims: IBetterAuthJwtClaims): void {
    const now = Date.now();
    const tokenExpMs =
      typeof claims.exp === 'number' ? claims.exp * 1_000 : now;
    const expiresAtMs = Math.min(now + CLAIMS_CACHE_TTL_MS, tokenExpMs);

    if (expiresAtMs <= now) {
      return;
    }

    if (this.claimsCache.size >= CLAIMS_CACHE_MAX_ENTRIES) {
      // Map iteration is insertion-ordered; dropping the oldest entry keeps
      // the cache bounded without tracking recency.
      const oldest = this.claimsCache.keys().next().value;
      if (oldest) {
        this.claimsCache.delete(oldest);
      }
    }

    this.claimsCache.set(token, { claims, expiresAtMs });
  }

  /**
   * better-auth's `verifyJWT` helper reads `getCurrentAuthContext()` instead of
   * the endpoint `ctx`. When that ALS slot is empty (Nest guard / bundled API),
   * `api.verifyJWT` returns a null payload for a token we just minted. The
   * public JWKS endpoint uses the handler `ctx` directly — verify against it.
   */
  private async verifyTokenAgainstJwks(
    token: string,
  ): Promise<Record<string, unknown>> {
    if (!this.instance) {
      throw new UnauthorizedException('Invalid token');
    }

    let kid: string | undefined;
    let alg: string | undefined;
    try {
      const header = decodeProtectedHeader(token);
      kid = header.kid;
      alg = header.alg;
    } catch {
      throw new UnauthorizedException('Invalid token');
    }

    if (!kid) {
      throw new UnauthorizedException('Invalid token');
    }

    const cryptoKey = await this.resolveJwksKey(kid, alg);

    try {
      const { payload } = await jwtVerify(token, cryptoKey);
      return payload as Record<string, unknown>;
    } catch {
      throw new UnauthorizedException('Invalid token');
    }
  }

  private async resolveJwksKey(
    kid: string,
    alg: string | undefined,
  ): Promise<CryptoKey | Uint8Array> {
    const now = Date.now();
    const cached = this.jwksKeyCache.get(kid);
    if (cached && cached.expiresAtMs > now) {
      return cached.key;
    }

    if (!this.instance) {
      throw new UnauthorizedException('Invalid token');
    }

    let keys: IJwksPublicKey[];
    try {
      const jwks = (await this.instance.api.getJwks()) as IJwksResponse;
      keys = Array.isArray(jwks.keys) ? jwks.keys : [];
    } catch {
      throw new UnauthorizedException('Invalid token');
    }

    const expiresAtMs = now + JWKS_KEY_CACHE_TTL_MS;
    const jwk = keys.find((key) => key.kid === kid);
    if (!jwk) {
      this.jwksKeyCache.delete(kid);
      throw new UnauthorizedException('Invalid token');
    }

    try {
      const imported = await importJWK(jwk as JWK, jwk.alg ?? alg ?? 'EdDSA');
      // Prune expired entries on refresh so rotated kids do not accumulate.
      for (const [cachedKid, entry] of this.jwksKeyCache) {
        if (entry.expiresAtMs <= now) {
          this.jwksKeyCache.delete(cachedKid);
        }
      }
      this.jwksKeyCache.set(kid, { expiresAtMs, key: imported });
      return imported;
    } catch {
      throw new UnauthorizedException('Invalid token');
    }
  }
}

function readVerifyJwtPayload(result: unknown): Record<string, unknown> | null {
  if (!result || typeof result !== 'object') {
    return null;
  }

  const record = result as { payload?: unknown; sub?: unknown };
  if (record.payload && typeof record.payload === 'object') {
    return record.payload as Record<string, unknown>;
  }

  if (typeof record.sub === 'string') {
    return record as Record<string, unknown>;
  }

  return null;
}
