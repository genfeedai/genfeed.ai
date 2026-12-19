import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isObjectLike } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  IDesktopSession as IDesktopContractSession,
  IDesktopEnvironment,
} from '@genfeedai/contracts/desktop';
import {
  assertCredentialStorageAvailable,
  decryptCredential,
  encryptCredential,
  isCredentialStorageAvailable,
} from './secure-storage.util';
import type { DesktopKeyValueStore } from './store.service';

const PLUS_SIGNS_PATTERN = /\+/g;
const SLASHES_PATTERN = /\//g;
const BASE64_PADDING_PATTERN = /=+$/;
const WHITESPACE_CHAR_PATTERN = /\s/;

const SESSION_STORAGE_KEY = 'desktop.session';
const PENDING_AUTH_STORAGE_KEY = 'desktop.pendingAuth';
const CLOUD_SERVER_ID = 'cloud';

/**
 * Each Genfeed server keeps its own stored session/`gf_` key so switching
 * servers never signs the user out of the other one. Cloud keeps the
 * original key names.
 */
export const buildDesktopSessionStorageKey = (serverId: string): string =>
  serverId === CLOUD_SERVER_ID
    ? SESSION_STORAGE_KEY
    : `${SESSION_STORAGE_KEY}.${serverId}`;

const buildPendingAuthStorageKey = (serverId: string): string =>
  serverId === CLOUD_SERVER_ID
    ? PENDING_AUTH_STORAGE_KEY
    : `${PENDING_AUTH_STORAGE_KEY}.${serverId}`;
const DESKTOP_AUTH_SCHEME = 'genfeedai-desktop';
const DESKTOP_AUTH_PATH = 'auth';
const DESKTOP_AUTH_PROTOCOL = `${DESKTOP_AUTH_SCHEME}:`;
const DESKTOP_AUTH_ALLOWED_PATHS = new Set(['', '/']);
const SESSION_COOKIE_NAMES = new Set([
  '__Secure-better-auth.session_token',
  'better-auth.session_token',
]);

interface DesktopAuthExchangeResponse {
  issuedAt?: string;
  session?: unknown;
  token?: string;
  userEmail?: string;
  userId?: string;
  userName?: string;
}

interface DesktopCookieSetDetails {
  expirationDate: number;
  httpOnly: boolean;
  name: string;
  path: string;
  sameSite: 'lax' | 'no_restriction' | 'strict';
  secure: boolean;
  url: string;
  value: string;
}

interface DesktopCookieGetFilter {
  name: string;
  url: string;
}

interface DesktopStoredCookie {
  name: string;
  value: string;
}

export interface DesktopCookieStore {
  get(filter: DesktopCookieGetFilter): Promise<DesktopStoredCookie[]>;
  remove(url: string, name: string): Promise<void>;
  set(details: DesktopCookieSetDetails): Promise<void>;
}

export interface IDesktopSessionCookie {
  cookieName: string;
  cookieValue: string;
  expiresAt: string;
  httpOnly: boolean;
  path: string;
  sameSite: 'lax' | 'none' | 'strict';
  secure: boolean;
}

export interface IDesktopSession extends IDesktopContractSession {
  sessionCookie: IDesktopSessionCookie;
}

interface IDesktopAuthCallbackError {
  code: 'exchange-failed' | 'invalid-callback' | 'session-cookie-unavailable';
  message: string;
}

export type DesktopAuthCallbackResult =
  | {
      error: IDesktopAuthCallbackError;
      isOk: false;
    }
  | {
      isOk: true;
      session: IDesktopSession;
      /** Where the sign-in that just completed started (#6276). */
      continuation?: string;
    };

interface PendingDesktopAuth {
  codeVerifier: string;
  /**
   * Product path the shell reopens once this attempt completes. Bound to the
   * attempt (and persisted with it) so a callback from an older sign-in can
   * never take a newer one's destination, and a restart keeps it.
   */
  continuation?: string;
  state: string;
}

const MAX_CONTINUATION_LENGTH = 2048;

/** Shape check only; the landing URL is validated where it is opened. */
function readContinuation(value: unknown): string | undefined {
  return typeof value === 'string' &&
    value.startsWith('/') &&
    value.length <= MAX_CONTINUATION_LENGTH
    ? value
    : undefined;
}

interface ResolvedDesktopUser {
  userEmail?: string;
  userId: string;
  userName?: string;
}

const isOptionalString = (value: unknown): value is string | undefined =>
  value === undefined || typeof value === 'string';

const parseDesktopAuthExchangeResponse = (
  value: unknown,
): DesktopAuthExchangeResponse | null => {
  if (!isObjectLike(value)) {
    return null;
  }

  const { issuedAt, session, token, userEmail, userId, userName } = value;

  if (
    !isOptionalString(issuedAt) ||
    (issuedAt !== undefined && !Number.isFinite(Date.parse(issuedAt))) ||
    !isOptionalString(token) ||
    !isOptionalString(userEmail) ||
    !isOptionalString(userId) ||
    !isOptionalString(userName)
  ) {
    return null;
  }

  return {
    issuedAt,
    session,
    token,
    userEmail,
    userId,
    userName,
  };
};

const parseWhoamiUser = (value: unknown): ResolvedDesktopUser | null => {
  if (
    !isObjectLike(value) ||
    !isObjectLike(value.data) ||
    !isObjectLike(value.data.user)
  ) {
    return null;
  }

  const { email, id, name } = value.data.user;

  if (
    !isOptionalString(email) ||
    typeof id !== 'string' ||
    id.length === 0 ||
    !isOptionalString(name)
  ) {
    return null;
  }

  return {
    userEmail: email,
    userId: id,
    userName: name,
  };
};

const parseSessionCookie = (value: unknown): IDesktopSessionCookie | null => {
  if (!isObjectLike(value)) {
    return null;
  }

  const {
    cookieName,
    cookieValue,
    expiresAt,
    httpOnly,
    path,
    sameSite,
    secure,
  } = value;
  const expirationTime =
    typeof expiresAt === 'string' ? Date.parse(expiresAt) : Number.NaN;

  if (
    typeof cookieName !== 'string' ||
    !SESSION_COOKIE_NAMES.has(cookieName) ||
    typeof cookieValue !== 'string' ||
    cookieValue.length === 0 ||
    typeof expiresAt !== 'string' ||
    !Number.isFinite(expirationTime) ||
    typeof httpOnly !== 'boolean' ||
    path !== '/' ||
    (sameSite !== 'lax' && sameSite !== 'none' && sameSite !== 'strict') ||
    typeof secure !== 'boolean'
  ) {
    return null;
  }

  return {
    cookieName,
    cookieValue,
    expiresAt,
    httpOnly,
    path,
    sameSite,
    secure,
  };
};

const parseDesktopSession = (value: unknown): IDesktopSession | null => {
  if (!isObjectLike(value)) {
    return null;
  }

  const { issuedAt, sessionCookie, token, userEmail, userId, userName } = value;
  const parsedCookie = parseSessionCookie(sessionCookie);

  if (
    typeof issuedAt !== 'string' ||
    !Number.isFinite(Date.parse(issuedAt)) ||
    !parsedCookie ||
    typeof token !== 'string' ||
    !token.startsWith('gf_') ||
    !isOptionalString(userEmail) ||
    typeof userId !== 'string' ||
    userId.length === 0 ||
    !isOptionalString(userName)
  ) {
    return null;
  }

  return {
    issuedAt,
    sessionCookie: parsedCookie,
    token,
    userEmail,
    userId,
    userName,
  };
};

const serializeSession = (session: IDesktopSession): string =>
  JSON.stringify(session);

const deserializeSession = (value: string): IDesktopSession | null =>
  parseDesktopSession(JSON.parse(value) as unknown);

const toBase64Url = (input: Buffer): string =>
  input
    .toString('base64')
    .replace(PLUS_SIGNS_PATTERN, '-')
    .replace(SLASHES_PATTERN, '_')
    .replace(BASE64_PADDING_PATTERN, '');

const createCodeVerifier = (): string => toBase64Url(randomBytes(32));
const createState = (): string => toBase64Url(randomBytes(24));
const createCodeChallenge = (verifier: string): string =>
  toBase64Url(createHash('sha256').update(verifier).digest());
const safeEqual = (left: string, right: string): boolean => {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  return (
    leftBuffer.length === rightBuffer.length &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
};

const isExpectedDesktopCallbackUrl = (url: URL): boolean =>
  url.protocol === DESKTOP_AUTH_PROTOCOL &&
  url.hostname === DESKTOP_AUTH_PATH &&
  DESKTOP_AUTH_ALLOWED_PATHS.has(url.pathname);

/**
 * Names the cookie, its target URL, and every flag we asked for — without the
 * value — so a failed install is diagnosable from a log line alone.
 */
const describeCookieAttempt = (details: DesktopCookieSetDetails): string =>
  `(name=${details.name} url=${details.url} path=${details.path} secure=${details.secure} httpOnly=${details.httpOnly} sameSite=${details.sameSite} expirationDate=${details.expirationDate})`;

const failedCallback = (
  code: IDesktopAuthCallbackError['code'],
  message: string,
): DesktopAuthCallbackResult => ({
  error: { code, message },
  isOk: false,
});

const parseApiErrorDetail = (value: unknown): string | null => {
  if (!isObjectLike(value) || !Array.isArray(value.errors)) {
    return null;
  }

  const [first] = value.errors;

  if (!isObjectLike(first) || typeof first.detail !== 'string') {
    return null;
  }

  const detail = first.detail.trim();
  return detail.length > 0 ? detail : null;
};

const formatExchangeFailureMessage = (
  status: number,
  rawBody: string,
): string => {
  if (status === 401) {
    return 'The Genfeed API blocked desktop sign-in as unauthorized. POST /auth/desktop/exchange must be public.';
  }

  let detail: string | null = null;

  try {
    detail = parseApiErrorDetail(JSON.parse(rawBody) as unknown);
  } catch {
    detail = null;
  }

  if (
    detail &&
    (detail.startsWith('Invalid desktop') ||
      detail.startsWith('Expired desktop') ||
      detail.includes('Better Auth is required'))
  ) {
    return detail;
  }

  return `Genfeed could not finish desktop sign-in (HTTP ${status}). Try again.`;
};

const SESSION_CHECK_TIMEOUT_MS = 4_000;

type DesktopLog = (level: 'error' | 'info', message: string) => void;

type CredentialCheck<T> =
  | { status: 'rejected'; reason: string }
  | { status: 'unavailable'; reason: string }
  | { status: 'valid'; value: T };

interface ConfirmedDesktopSession {
  sessionExpiresAt: string;
  user: ResolvedDesktopUser;
}

export type DesktopSessionCheck = CredentialCheck<ConfirmedDesktopSession>;

/** Names a failure (`TimeoutError`, `ENOTFOUND`) without its message. */
const describeNetworkError = (error: unknown): string => {
  if (!(error instanceof Error)) return 'unknown error';
  const { cause } = error;
  return isObjectLike(cause) && typeof cause.code === 'string'
    ? cause.code
    : error.name;
};

/**
 * Asks the API one question about a stored credential. Only `parse` (for a 2xx
 * body) or a 401 can reject it; a network error, timeout, 5xx, rate limit or
 * unreadable body says nothing about the credential and is `unavailable`.
 */
async function checkCredential<T>(
  name: string,
  url: string,
  headers: Record<string, string>,
  parse: (body: unknown) => CredentialCheck<T>,
): Promise<CredentialCheck<T>> {
  try {
    const response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(SESSION_CHECK_TIMEOUT_MS),
    });

    if (response.status === 401) {
      return { reason: `${name} rejected (HTTP 401)`, status: 'rejected' };
    }

    if (!response.ok) {
      return {
        reason: `${name} check failed (HTTP ${response.status})`,
        status: 'unavailable',
      };
    }

    return parse(await response.json());
  } catch (error) {
    return {
      reason: `${name} check failed (${describeNetworkError(error)})`,
      status: 'unavailable',
    };
  }
}

const parseApiKeyCheck = (
  body: unknown,
): CredentialCheck<ResolvedDesktopUser> => {
  const user = parseWhoamiUser(body);

  return user
    ? { status: 'valid', value: user }
    : { reason: 'API key check was unreadable', status: 'unavailable' };
};

/** Better Auth answers 200 `null` once a session is revoked or expired. */
const parseWebSessionCheck = (body: unknown): CredentialCheck<string> => {
  if (body === null) {
    return {
      reason: 'web session was revoked or has expired',
      status: 'rejected',
    };
  }

  const expiresAt =
    isObjectLike(body) && isObjectLike(body.session)
      ? body.session.expiresAt
      : undefined;

  return typeof expiresAt === 'string' && Number.isFinite(Date.parse(expiresAt))
    ? { status: 'valid', value: expiresAt }
    : { reason: 'web session check was unreadable', status: 'unavailable' };
};

/**
 * Checks both stored credentials. Reading the web session is also what renews
 * it: the server extends a session that is in use and returns the new expiry.
 */
async function checkDesktopSession(
  apiEndpoint: string,
  session: IDesktopSession,
): Promise<DesktopSessionCheck> {
  const { cookieName, cookieValue } = session.sessionCookie;
  const [apiKey, webSession] = await Promise.all([
    checkCredential(
      'API key',
      `${apiEndpoint}/auth/whoami`,
      {
        Authorization: `Bearer ${session.token}`,
        'Content-Type': 'application/json',
      },
      parseApiKeyCheck,
    ),
    checkCredential(
      'web session',
      `${apiEndpoint}/auth/get-session`,
      { Cookie: `${cookieName}=${cookieValue}` },
      parseWebSessionCheck,
    ),
  ]);

  if (apiKey.status === 'rejected') return apiKey;
  if (webSession.status === 'rejected') return webSession;
  if (apiKey.status === 'unavailable') return apiKey;
  if (webSession.status === 'unavailable') return webSession;

  return {
    status: 'valid',
    value: { sessionExpiresAt: webSession.value, user: apiKey.value },
  };
}

export class DesktopSessionService {
  static prefetchSessionCheck(
    store: DesktopKeyValueStore,
    environment: IDesktopEnvironment,
  ): Promise<DesktopSessionCheck> | undefined {
    const serverId = environment.serverId || CLOUD_SERVER_ID;
    const stored = store.getValueSync(buildDesktopSessionStorageKey(serverId));

    if (!stored || !isCredentialStorageAvailable()) {
      return undefined;
    }

    let session: IDesktopSession | null;
    try {
      session = deserializeSession(decryptCredential(stored));
    } catch {
      return undefined;
    }

    return session
      ? checkDesktopSession(environment.apiEndpoint, session)
      : undefined;
  }

  private cachedRawSession: string | null = null;
  private cachedSession: IDesktopSession | null = null;
  private hasCachedSession = false;
  private isSessionUnconfirmed = false;
  private lastMutation: Promise<unknown> = Promise.resolve();
  private pendingAuth: PendingDesktopAuth | null = null;
  private readonly pendingAuthStorageKey: string;
  private readonly sessionStorageKey: string;

  constructor(
    private readonly store: DesktopKeyValueStore,
    private readonly environment: IDesktopEnvironment,
    private readonly appOrigin: string,
    private readonly cookies: DesktopCookieStore,
    private readonly log: DesktopLog,
  ) {
    const serverId = environment.serverId || CLOUD_SERVER_ID;
    this.sessionStorageKey = buildDesktopSessionStorageKey(serverId);
    this.pendingAuthStorageKey = buildPendingAuthStorageKey(serverId);
  }

  getEnvironment(): IDesktopEnvironment {
    return this.environment;
  }

  private setSessionCache(
    raw: string | null,
    session: IDesktopSession | null,
  ): void {
    this.cachedRawSession = raw;
    this.cachedSession = session;
    this.hasCachedSession = true;
  }

  private clearSessionCache(): void {
    this.cachedRawSession = null;
    this.cachedSession = null;
    this.hasCachedSession = false;
  }

  getSession(): IDesktopSession | null {
    const stored = this.store.getValueSync(this.sessionStorageKey);

    if (!stored) {
      this.setSessionCache(null, null);
      return null;
    }

    // Without a keychain (or the plaintext opt-in) the stored value cannot be
    // read; keep it so it works again once the keychain is available.
    if (!isCredentialStorageAvailable()) {
      return null;
    }

    if (this.hasCachedSession && this.cachedRawSession === stored) {
      return this.cachedSession;
    }

    // A value that does not decrypt or parse is kept, not deleted: the OS can
    // refuse the keychain for one launch. The next sign-in overwrites it.
    let session: IDesktopSession | null = null;
    try {
      session = deserializeSession(decryptCredential(stored));
    } catch {
      session = null;
    }

    if (!session) {
      this.log('error', 'desktop login could not be read; it was kept');
    }
    this.setSessionCache(stored, session);
    return session;
  }

  /**
   * Runs changes to the stored login one at a time, so a background check can
   * never undo a sign-in or sign-out that happened while it was running.
   */
  private runExclusive<T>(change: () => Promise<T>): Promise<T> {
    const result = this.lastMutation.then(change);
    this.lastMutation = result.catch(() => undefined);
    return result;
  }

  private async persistSession(session: IDesktopSession): Promise<void> {
    const payload = serializeSession(session);
    const encrypted = encryptCredential(payload);
    await this.store.setValue(this.sessionStorageKey, encrypted);
    this.setSessionCache(encrypted, session);
  }

  private async applySessionCookie(
    sessionCookie: IDesktopSessionCookie,
  ): Promise<void> {
    const expirationDate = Math.floor(
      Date.parse(sessionCookie.expiresAt) / 1_000,
    );

    // The cookie name stays byte-identical to the one the API issued —
    // `__Secure-` prefixed names install fine on `http://127.0.0.1`, because
    // Chromium keys prefix validation to the Secure Contexts "potentially
    // trustworthy origin" definition and loopback qualifies (crbug 40202941).
    // Renaming or downgrading it here would desynchronise the shell cookie jar
    // from what `/v1/auth/get-session` expects.
    const details: DesktopCookieSetDetails = {
      expirationDate,
      httpOnly: sessionCookie.httpOnly,
      name: sessionCookie.cookieName,
      path: sessionCookie.path,
      sameSite:
        sessionCookie.sameSite === 'none'
          ? 'no_restriction'
          : sessionCookie.sameSite,
      secure: sessionCookie.secure,
      url: this.appOrigin,
      value: sessionCookie.cookieValue,
    };

    try {
      await this.cookies.set(details);
    } catch (error) {
      process.stderr.write(
        `[desktop] failed to install Better Auth session cookie ${describeCookieAttempt(details)}: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      throw new Error(
        `Desktop session cookie could not be installed ${describeCookieAttempt(details)}.`,
      );
    }

    // `cookies.set` resolving is not proof the jar accepted the cookie: the
    // main-process path layers Electron's own URL/attribute checks on top of
    // Chromium's `CanonicalCookie` validation, and a silently dropped cookie
    // leaves the renderer unauthenticated with no error anywhere. Read it back
    // once per install and fail loudly instead.
    const installed = await this.cookies.get({
      name: details.name,
      url: details.url,
    });

    if (!installed.some((cookie) => cookie.value === details.value)) {
      process.stderr.write(
        `[desktop] Better Auth session cookie was dropped by the cookie jar ${describeCookieAttempt(details)}\n`,
      );
      throw new Error(
        `Desktop session cookie was not retained by the cookie jar ${describeCookieAttempt(details)}.`,
      );
    }
  }

  private async removeSessionCookie(
    sessionCookie: IDesktopSessionCookie,
  ): Promise<void> {
    await this.cookies.remove(this.appOrigin, sessionCookie.cookieName);
  }

  setSession(session: IDesktopSession): Promise<IDesktopSession> {
    return this.runExclusive(() => this.replaceSession(session));
  }

  private async replaceSession(
    session: IDesktopSession,
  ): Promise<IDesktopSession> {
    assertCredentialStorageAvailable();

    const previousStored = this.store.getValueSync(this.sessionStorageKey);
    const previousSession = this.getSession();

    if (Date.parse(session.sessionCookie.expiresAt) <= Date.now()) {
      throw new Error('Desktop session cookie is already expired.');
    }

    await this.applySessionCookie(session.sessionCookie);

    try {
      await this.persistSession(session);

      if (
        previousSession &&
        previousSession.sessionCookie.cookieName !==
          session.sessionCookie.cookieName
      ) {
        await this.removeSessionCookie(previousSession.sessionCookie);
      }
    } catch (error) {
      // Put back the exact stored value, even one this launch could not read.
      this.clearSessionCache();
      if (previousStored) {
        await this.store.setValue(this.sessionStorageKey, previousStored);
      } else {
        await this.store.deleteValue(this.sessionStorageKey);
      }

      try {
        await this.removeSessionCookie(session.sessionCookie);
        if (previousSession) {
          await this.applySessionCookie(previousSession.sessionCookie);
        }
      } catch (rollbackError) {
        process.stderr.write(
          `[desktop] failed to roll back session cookie replacement: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}\n`,
        );
      }

      throw error;
    }

    this.isSessionUnconfirmed = false;
    return session;
  }

  /** Ends the login. `reason` is logged, so it must not carry a secret. */
  clearSession(reason: string): Promise<void> {
    return this.runExclusive(async () => {
      const stored = this.store.getValueSync(this.sessionStorageKey);
      const previousSession = this.getSession();

      this.setSessionCache(null, null);
      await this.store.deleteValue(this.sessionStorageKey);

      if (previousSession) {
        try {
          await this.removeSessionCookie(previousSession.sessionCookie);
        } catch (error) {
          await this.persistSession(previousSession);
          throw error;
        }
      } else {
        await this.removeShellSessionCookies();
      }

      this.isSessionUnconfirmed = false;
      if (stored) {
        this.log('info', `desktop signed out: ${reason}`);
      }
    });
  }

  /**
   * Removes this server's cookie from the shell cookie jar but keeps the
   * stored session, so switching servers does not sign the user out.
   */
  async detachShellCookie(): Promise<void> {
    await this.removeShellSessionCookies();
  }

  private async removeShellSessionCookies(): Promise<void> {
    for (const cookieName of SESSION_COOKIE_NAMES) {
      try {
        await this.cookies.remove(this.appOrigin, cookieName);
      } catch {
        // A missing cookie is already detached.
      }
    }
  }

  getLoginUrl(continuation?: string): string {
    assertCredentialStorageAvailable();

    const codeVerifier = createCodeVerifier();
    const state = createState();
    const validContinuation = readContinuation(continuation);
    this.persistPendingAuth({
      codeVerifier,
      ...(validContinuation ? { continuation: validContinuation } : {}),
      state,
    });

    const url = new URL(this.environment.authEndpoint);
    const returnTo = `${DESKTOP_AUTH_SCHEME}://${DESKTOP_AUTH_PATH}`;
    url.searchParams.set('code_challenge', createCodeChallenge(codeVerifier));
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('desktop', '1');
    url.searchParams.set('return_to', returnTo);
    url.searchParams.set('state', state);
    return url.toString();
  }

  private persistPendingAuth(pending: PendingDesktopAuth): void {
    this.pendingAuth = pending;
    const payload = JSON.stringify(pending);
    this.store.setValueSync(
      this.pendingAuthStorageKey,
      encryptCredential(payload),
    );
  }

  private readStoredPendingAuth(): PendingDesktopAuth | null {
    const stored = this.store.getValueSync(this.pendingAuthStorageKey);

    if (!stored || !isCredentialStorageAvailable()) {
      return null;
    }

    try {
      const raw = decryptCredential(stored);
      const parsed = JSON.parse(raw) as unknown;

      if (
        !parsed ||
        typeof parsed !== 'object' ||
        typeof (parsed as PendingDesktopAuth).codeVerifier !== 'string' ||
        typeof (parsed as PendingDesktopAuth).state !== 'string'
      ) {
        return null;
      }

      const continuation = readContinuation(
        (parsed as PendingDesktopAuth).continuation,
      );
      return {
        codeVerifier: (parsed as PendingDesktopAuth).codeVerifier,
        ...(continuation ? { continuation } : {}),
        state: (parsed as PendingDesktopAuth).state,
      };
    } catch {
      void this.store.deleteValue(this.pendingAuthStorageKey);
      return null;
    }
  }

  private getPendingAuth(): PendingDesktopAuth | null {
    this.pendingAuth ??= this.readStoredPendingAuth();
    return this.pendingAuth;
  }

  private clearPendingAuth(): void {
    this.pendingAuth = null;
    void this.store.deleteValue(this.pendingAuthStorageKey);
  }

  /**
   * Unpackaged/source Electron builds often cannot receive `genfeedai-desktop://`.
   * The browser then shows a one-time authorize code; paste it here (or paste
   * the full callback URL) to finish the same PKCE exchange.
   */
  buildCallbackUrlFromPaste(raw: string): string | null {
    const trimmed = raw.trim();

    if (!trimmed) {
      return null;
    }

    if (trimmed.startsWith(`${DESKTOP_AUTH_SCHEME}:`)) {
      return trimmed;
    }

    if (trimmed.includes('://') || WHITESPACE_CHAR_PATTERN.test(trimmed)) {
      return null;
    }

    if (trimmed.length < 8 || trimmed.length > 2048) {
      return null;
    }

    const pendingState = this.getPendingAuth()?.state;

    if (!pendingState) {
      return null;
    }

    const url = new URL(`${DESKTOP_AUTH_SCHEME}://${DESKTOP_AUTH_PATH}`);
    url.searchParams.set('code', trimmed);
    url.searchParams.set('state', pendingState);
    return url.toString();
  }

  private async exchangeDesktopCode(
    code: string,
    state: string,
  ): Promise<DesktopAuthCallbackResult> {
    const pendingAuth = this.getPendingAuth();

    if (!pendingAuth || !safeEqual(pendingAuth.state, state)) {
      return failedCallback(
        'invalid-callback',
        'The desktop sign-in request expired. Start sign-in again.',
      );
    }

    try {
      const response = await fetch(
        `${this.environment.apiEndpoint}/auth/desktop/exchange`,
        {
          body: JSON.stringify({
            code,
            codeVerifier: pendingAuth.codeVerifier,
            state,
          }),
          headers: {
            'Content-Type': 'application/json',
          },
          method: 'POST',
        },
      );

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        process.stderr.write(
          `[desktop] auth exchange failed: ${response.status} ${errorBody.slice(0, 500)}\n`,
        );
        return failedCallback(
          'exchange-failed',
          formatExchangeFailureMessage(response.status, errorBody),
        );
      }

      // A newer sign-in may have started while this exchange was in flight;
      // only clear the attempt this callback belongs to.
      if (this.getPendingAuth()?.state === pendingAuth.state) {
        this.clearPendingAuth();
      }

      const payload = parseDesktopAuthExchangeResponse(await response.json());
      const sessionCookie = parseSessionCookie(payload?.session);

      if (
        !payload?.token?.startsWith('gf_') ||
        !payload?.userId ||
        !sessionCookie
      ) {
        return failedCallback(
          'session-cookie-unavailable',
          'Genfeed signed in, but did not return a usable desktop session cookie. Try again after the API is updated.',
        );
      }

      try {
        const session = await this.setSession({
          issuedAt: payload.issuedAt ?? new Date().toISOString(),
          sessionCookie,
          token: payload.token,
          userEmail: payload.userEmail,
          userId: payload.userId,
          userName: payload.userName,
        });

        return {
          isOk: true,
          session,
          ...(pendingAuth.continuation
            ? { continuation: pendingAuth.continuation }
            : {}),
        };
      } catch {
        return failedCallback(
          'session-cookie-unavailable',
          'The desktop session cookie could not be installed. Sign-in was cancelled safely.',
        );
      }
    } catch {
      return failedCallback(
        'exchange-failed',
        'Genfeed could not finish desktop sign-in. Check your connection and try again.',
      );
    }
  }

  /** True while the stored login is kept without the API confirming it. */
  get hasUnconfirmedSession(): boolean {
    return this.isSessionUnconfirmed;
  }

  /**
   * Confirms the stored login with the API and records its renewed expiry.
   * Only a rejected credential ends the login; when the API cannot answer, the
   * login is kept and `hasUnconfirmedSession` asks the caller to try again.
   */
  async validateStoredSession(
    prefetchedCheck?: Promise<DesktopSessionCheck>,
  ): Promise<IDesktopSession | null> {
    const storedSession = this.getSession();

    if (!storedSession) {
      return this.runExclusive(async () => {
        const currentSession = this.getSession();
        if (!currentSession) {
          this.isSessionUnconfirmed = false;
          // Another server's session cookie may still sit in the shell jar.
          await this.removeShellSessionCookies();
        }
        return currentSession;
      });
    }

    const checkPromise =
      prefetchedCheck ??
      checkDesktopSession(this.environment.apiEndpoint, storedSession);

    await this.runExclusive(async () => {
      if (
        this.getSession()?.token === storedSession.token &&
        Date.parse(storedSession.sessionCookie.expiresAt) > Date.now()
      ) {
        await this.ensureSessionCookie(storedSession.sessionCookie);
      }
    });

    const check = await checkPromise;

    return this.runExclusive(async () => {
      // Signing in, out or switching accounts during the check wins over it.
      const currentSession = this.getSession();
      if (currentSession?.token !== storedSession.token) {
        return currentSession;
      }

      this.isSessionUnconfirmed = check.status === 'unavailable';

      if (check.status === 'rejected') {
        this.setSessionCache(null, null);
        await this.store.deleteValue(this.sessionStorageKey);
        await this.removeShellSessionCookies();
        this.log('info', `desktop signed out: ${check.reason}`);
        return null;
      }

      if (check.status === 'unavailable') {
        this.log('info', `desktop login kept: ${check.reason}`);
        return currentSession;
      }

      return this.recordConfirmedSession(currentSession, check.value);
    });
  }

  private async ensureSessionCookie(
    sessionCookie: IDesktopSessionCookie,
  ): Promise<void> {
    try {
      const installed = await this.cookies.get({
        name: sessionCookie.cookieName,
        url: this.appOrigin,
      });

      if (
        installed.some((cookie) => cookie.value === sessionCookie.cookieValue)
      ) {
        return;
      }

      await this.applySessionCookie(sessionCookie);
    } catch (error) {
      this.log(
        'error',
        `desktop login kept without its cookie: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async recordConfirmedSession(
    storedSession: IDesktopSession,
    { sessionExpiresAt, user }: ConfirmedDesktopSession,
  ): Promise<IDesktopSession> {
    const isRenewed =
      Date.parse(sessionExpiresAt) !==
      Date.parse(storedSession.sessionCookie.expiresAt);
    const isUnchanged =
      !isRenewed &&
      user.userId === storedSession.userId &&
      user.userEmail === storedSession.userEmail &&
      user.userName === storedSession.userName;

    if (isUnchanged) {
      return storedSession;
    }

    const updatedSession: IDesktopSession = {
      ...storedSession,
      ...user,
      sessionCookie: {
        ...storedSession.sessionCookie,
        expiresAt: sessionExpiresAt,
      },
    };

    try {
      if (isRenewed) {
        await this.applySessionCookie(updatedSession.sessionCookie);
      }
      await this.persistSession(updatedSession);
      return updatedSession;
    } catch (error) {
      this.log(
        'error',
        `desktop login kept without its renewal: ${error instanceof Error ? error.message : String(error)}`,
      );
      return storedSession;
    }
  }

  async handleCallback(rawUrl: string): Promise<DesktopAuthCallbackResult> {
    try {
      const url = new URL(rawUrl);

      if (!isExpectedDesktopCallbackUrl(url)) {
        return failedCallback(
          'invalid-callback',
          'The desktop sign-in callback was invalid.',
        );
      }

      const error = url.searchParams.get('error');
      const state = url.searchParams.get('state');

      if (error) {
        if (
          state &&
          this.pendingAuth &&
          safeEqual(this.pendingAuth.state, state)
        ) {
          this.pendingAuth = null;
        }

        return failedCallback(
          'exchange-failed',
          'Desktop sign-in was cancelled or denied.',
        );
      }

      const code = url.searchParams.get('code');
      const key = url.searchParams.get('key');

      if (!code || !state || key) {
        return failedCallback(
          'invalid-callback',
          'The desktop sign-in callback was incomplete.',
        );
      }

      return this.exchangeDesktopCode(code, state);
    } catch {
      return failedCallback(
        'invalid-callback',
        'The desktop sign-in callback was invalid.',
      );
    }
  }
}
