import { getSignedUrl } from '@aws-sdk/cloudfront-signer';
import { isFilesServiceHostname } from '@genfeedai/helpers/media/files-service-hostname.helper';

const TRAILING_SLASHES_PATTERN = /\/+$/;
const HTTP_PROTOCOL_PREFIX_PATTERN = /^https?:\/\//i;
const LEADING_SLASHES_PATTERN = /^\/+/;
const LOCAL_STORAGE_PREFIX_PATTERN = /^local\//;

/**
 * Media URLs are derived, never stored.
 *
 * The object key is the only persisted media identity. Every URL is built
 * from it per read, so changing the CDN host is a config change rather than a
 * data migration, and a URL can carry a short-lived CloudFront signature —
 * which a persisted column never could.
 *
 * These are pure functions shared by the Prisma result extension (which
 * computes `Ingredient.cdnUrl` on every read) and the API `MediaUrlService`.
 */

export interface MediaUrlSigningConfig {
  keyPairId: string;
  privateKey: string;
  ttlSeconds: number;
}

export interface MediaUrlConfig {
  /** Protected HTTP output must use an authorized record issuer. */
  isAuthorizationRequired?: boolean;
  /** CDN origin without a trailing slash, e.g. `https://cdn.genfeed.ai`. */
  cdnUrl: string;
  /** Present only when this deployment signs media URLs. */
  signing?: MediaUrlSigningConfig;
}

export interface MediaUrlOptions {
  /** `false` for objects that are public by design (share pages, OG images). */
  isSignable?: boolean;
}

/** Stored media identity an ingredient URL can be resolved from. */
export interface IngredientMediaSource {
  s3Key?: string | null;
  metadata?: { result?: string | null } | string | null;
}

const STAGING_CDN_ORIGIN = 'https://staging-cdn.genfeed.ai';

function trimSlash(value: string): string {
  return value.replace(TRAILING_SLASHES_PATTERN, '');
}

function isHttpUrl(value: string): boolean {
  return HTTP_PROTOCOL_PREFIX_PATTERN.test(value);
}

const MAX_PARSED_CDN_BASES = 8;
const parsedCdnBases = new Map<string, URL | null>();

/**
 * The configured CDN base, parsed once per distinct value. It is read for
 * every media row, so it is not re-parsed per call. Callers must not mutate
 * the returned URL.
 */
function parseCdnBase(cdnUrl: string): URL | null {
  const cached = parsedCdnBases.get(cdnUrl);
  if (cached !== undefined) {
    return cached;
  }
  if (parsedCdnBases.size >= MAX_PARSED_CDN_BASES) {
    parsedCdnBases.clear();
  }
  let parsed: URL | null;
  try {
    parsed = new URL(cdnUrl);
  } catch {
    parsed = null;
  }
  parsedCdnBases.set(cdnUrl, parsed);
  return parsed;
}

/**
 * The files host serves the files API and local-disk driver, not public media;
 * a files-host origin resolves to the public staging CDN instead.
 */
function publicCdnOrigin(cdnOrigin: string): string {
  const trimmed = trimSlash(cdnOrigin);
  const base = parseCdnBase(trimmed);
  return base && isFilesServiceHostname(base.hostname)
    ? STAGING_CDN_ORIGIN
    : trimmed;
}

function storageKeyFromPath(pathname: string): string | undefined {
  const key = pathname
    .replace(LEADING_SLASHES_PATTERN, '')
    .replace(LOCAL_STORAGE_PREFIX_PATTERN, '');
  return key || undefined;
}

function encodeObjectKey(objectKey: string): string {
  // Encode each segment so `?`, `#` or `%` in a key stay part of the path
  // instead of becoming a query string, fragment or escape.
  return objectKey
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function toPublicCdnUrl(value: string, origin: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }

  if (isHttpUrl(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const isLocalDiskPath = parsed.pathname.startsWith('/local/');
      if (isFilesServiceHostname(parsed.hostname) || isLocalDiskPath) {
        const key = storageKeyFromPath(parsed.pathname);
        return key ? `${origin}/${key}` : undefined;
      }
      // An absolute URL on any other host is kept verbatim: either this CDN
      // (signed later) or external media that is not ours to rewrite.
      return trimmed;
    } catch {
      return undefined;
    }
  }

  const key = storageKeyFromPath(trimmed);
  return key ? `${origin}/${encodeObjectKey(key)}` : undefined;
}

/**
 * Unsigned public URL for an ingredient, from its stored key or, failing that,
 * its metadata result. Never returns a files-host or `/local/` disk path.
 */
export function resolveIngredientMediaUrl(
  ingredient: IngredientMediaSource,
  cdnOrigin: string,
): string | undefined {
  const origin = publicCdnOrigin(cdnOrigin);

  const fromS3Key = ingredient.s3Key
    ? toPublicCdnUrl(ingredient.s3Key, origin)
    : undefined;
  if (fromS3Key) {
    return fromS3Key;
  }

  const metadata = ingredient.metadata;
  if (metadata && typeof metadata === 'object' && metadata.result) {
    return toPublicCdnUrl(metadata.result, origin);
  }

  return undefined;
}

/**
 * The longest a signature's expiry is rounded up. Within one window the same
 * object signs to the same URL, so the browser cache and the CDN edge keep
 * hitting instead of refetching on every API response.
 */
const MAX_EXPIRY_WINDOW_SECONDS = 300;

/**
 * Expiry for a URL signed at `nowMs`, rounded up to a window boundary. It is
 * never earlier than `now + ttl`, so rounding only lengthens validity (by less
 * than one window, at most a third of the TTL).
 */
function stableExpiryMs(nowMs: number, ttlSeconds: number): number {
  const windowMs =
    Math.max(
      1,
      Math.min(MAX_EXPIRY_WINDOW_SECONDS, Math.floor(ttlSeconds / 3)),
    ) * 1000;
  return Math.ceil((nowMs + ttlSeconds * 1000) / windowMs) * windowMs;
}

/**
 * Signed URLs by private key, then by expiry window, key pair and URL. Within
 * a window the signature is deterministic, so the second projection of a URL
 * (a cached response, the next request of a page build) reuses the first
 * instead of parsing the private key and signing again, which cost about
 * 0.9 ms of request-thread time per URL.
 */
const MAX_MEMOIZED_SIGNATURES = 2_000;
const MAX_MEMOIZED_PRIVATE_KEYS = 4;
const signedUrlsByPrivateKey = new Map<string, Map<string, string>>();

function readSignedUrlMemo(privateKey: string): Map<string, string> {
  const existing = signedUrlsByPrivateKey.get(privateKey);
  if (existing) return existing;
  if (signedUrlsByPrivateKey.size >= MAX_MEMOIZED_PRIVATE_KEYS) {
    signedUrlsByPrivateKey.clear();
  }
  const created = new Map<string, string>();
  signedUrlsByPrivateKey.set(privateKey, created);
  return created;
}

function rememberSignedUrl(
  memo: Map<string, string>,
  memoKey: string,
  signedUrl: string,
  nowMs: number,
): void {
  if (memo.size >= MAX_MEMOIZED_SIGNATURES) {
    // A finished window can never be asked for again.
    for (const entryKey of memo.keys()) {
      const windowEndMs = Number(entryKey.slice(0, entryKey.indexOf('|')));
      if (windowEndMs <= nowMs) memo.delete(entryKey);
    }
    if (memo.size >= MAX_MEMOIZED_SIGNATURES) memo.clear();
  }
  memo.set(memoKey, signedUrl);
}

/**
 * Signs `url` with the configured key pair.
 *
 * A failure never falls back to an unsigned URL — that would hand out exactly
 * the access this prevents. It throws so the caller fails closed.
 */
function sign(url: string, signing: MediaUrlSigningConfig): string {
  const nowMs = Date.now();
  const windowEndMs = stableExpiryMs(nowMs, signing.ttlSeconds);
  const memo = readSignedUrlMemo(signing.privateKey);
  const memoKey = `${windowEndMs}|${signing.keyPairId}|${url}`;
  const memoized = memo.get(memoKey);
  if (memoized !== undefined) return memoized;

  try {
    const signedUrl = getSignedUrl({
      dateLessThan: new Date(windowEndMs).toISOString(),
      keyPairId: signing.keyPairId,
      privateKey: signing.privateKey,
      url,
    });
    rememberSignedUrl(memo, memoKey, signedUrl, nowMs);
    return signedUrl;
  } catch {
    throw new Error('Could not sign the media URL');
  }
}

/** Absolute URL for an encoded path on this CDN, signed when configured. */
function buildFromEncodedPath(
  encodedPath: string,
  config: MediaUrlConfig,
  options: MediaUrlOptions,
): string {
  const url = `${trimSlash(config.cdnUrl)}/${encodedPath}`;
  const isSignable = options.isSignable ?? true;

  if (!isSignable || !config.signing) {
    return url;
  }

  return sign(url, config.signing);
}

/** Absolute, optionally signed URL for a raw object key. */
export function buildMediaUrl(
  objectKey: string,
  config: MediaUrlConfig,
  options: MediaUrlOptions = {},
): string {
  const normalizedKey = objectKey.replace(LEADING_SLASHES_PATTERN, '');
  if (!normalizedKey.trim()) {
    throw new Error('objectKey is required to build a media URL');
  }

  return buildFromEncodedPath(encodeObjectKey(normalizedKey), config, options);
}

/**
 * Signs an absolute URL on this CDN by recovering its encoded path.
 *
 * Any existing query string is discarded so a stale signature never leaks
 * into the new one. The pathname stays encoded: decoding would turn `%2F`
 * into a separator and select a different object. URLs on any other origin
 * (providers, external media) are returned untouched.
 */
export function signCdnUrl(
  absoluteUrl: string,
  config: MediaUrlConfig,
  options: MediaUrlOptions = {},
): string {
  const cdnBase = parseCdnBase(config.cdnUrl);
  if (!cdnBase) {
    return absoluteUrl;
  }
  // The self-hosted disk driver stores `/local/<key>` without a host. A signing
  // deployment never stores one, so it is not signed there.
  if (!config.signing && absoluteUrl.startsWith('/local/')) {
    const key = storageKeyFromPath(absoluteUrl);
    return key ? buildMediaUrl(key, config, options) : absoluteUrl;
  }
  let parsed: URL;
  try {
    parsed = new URL(absoluteUrl);
  } catch {
    return absoluteUrl;
  }

  if (parsed.origin !== cdnBase.origin) {
    return absoluteUrl;
  }

  // A CDN base can carry a path (self-hosted serves local media under /local).
  // buildFromEncodedPath re-adds it, so the path must be recovered relative to
  // that base; a same-origin URL outside it is not ours to rewrite.
  const basePath = cdnBase.pathname.replace(TRAILING_SLASHES_PATTERN, '');
  let relativePath = parsed.pathname;
  if (basePath) {
    if (!relativePath.startsWith(`${basePath}/`)) {
      return absoluteUrl;
    }
    relativePath = relativePath.slice(basePath.length);
  }

  const encodedPath = relativePath.replace(LEADING_SLASHES_PATTERN, '');
  if (!encodedPath) {
    return absoluteUrl;
  }

  return buildFromEncodedPath(encodedPath, config, options);
}

/**
 * The URL served for an ingredient: resolved from its own stored key and
 * signed when configured. Record-bound by construction — the key is the
 * record's own server-written identity, never a caller-supplied string.
 */
export function ingredientMediaUrl(
  ingredient: IngredientMediaSource,
  config: MediaUrlConfig,
): string | null {
  const resolved = resolveIngredientMediaUrl(ingredient, config.cdnUrl);
  return resolved ? signCdnUrl(resolved, config) : null;
}

/**
 * Reads the computed `cdnUrl` an ingredient read carries at runtime.
 *
 * The Prisma result extension adds `cdnUrl` to every ingredient read, but the
 * client's static types do not include result extensions. Typed call sites
 * read it through this guard rather than a cast.
 */
export function readIngredientMediaUrl(
  row: object | null | undefined,
): string | undefined {
  if (!row || !('cdnUrl' in row)) {
    return undefined;
  }
  const value = row.cdnUrl;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Fills `cdnUrl` for external media on a read.
 *
 * The computed field derives `cdnUrl` from the row's own `s3Key`, but external
 * media (a provider-hosted avatar clip, a YouTube source) has no key: its link
 * lives on the metadata row's `result`, which a Prisma computed field cannot
 * reach. When a read loaded that metadata and the row has no URL of its own,
 * use the external link. `cdnUrl` is stripped from writes, so this can never
 * be persisted.
 */
export function withExternalMediaFallback(document: unknown): unknown {
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    return document;
  }
  if (readIngredientMediaUrl(document)) {
    return document;
  }
  if (!('metadata' in document)) {
    return document;
  }

  const metadata = document.metadata;
  if (!metadata || typeof metadata !== 'object' || !('result' in metadata)) {
    return document;
  }

  const result = metadata.result;
  if (typeof result !== 'string' || !isHttpUrl(result.trim())) {
    return document;
  }

  return { ...document, cdnUrl: result.trim() };
}

/**
 * The media URL of a row read straight from Prisma: its computed `cdnUrl`, or
 * for keyless external media the loaded `metadata.result`. The row must carry
 * `metadata` for the fallback to apply.
 */
export function readIngredientMediaUrlWithFallback(
  row: object | null | undefined,
): string | undefined {
  const resolved = withExternalMediaFallback(row);
  return resolved && typeof resolved === 'object'
    ? readIngredientMediaUrl(resolved)
    : undefined;
}

/**
 * Fails fast at boot when a key pair is configured but cannot sign.
 *
 * Signing runs inside every ingredient read, and a signing failure throws
 * rather than falling back to an unsigned URL. A bad key would otherwise
 * surface as every media read failing at runtime; this surfaces it once, at
 * startup, with a message that names the cause.
 */
export function assertMediaUrlSigningConfig(config: MediaUrlConfig): void {
  if (config.isAuthorizationRequired && !config.signing) {
    throw new Error(
      'Authorized media delivery requires configured CDN signing',
    );
  }
  if (!config.signing) {
    return;
  }

  try {
    sign(`${trimSlash(config.cdnUrl)}/signing-probe`, config.signing);
  } catch {
    throw new Error(
      'CDN signing is configured but the key pair cannot sign URLs; check the signing private key and key-pair id',
    );
  }
}
