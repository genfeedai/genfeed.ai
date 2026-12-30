import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { APP_USER_AGENT } from '@genfeedai/contracts/constants';
import { isObjectLike } from '@genfeedai/contracts/constants/type-guards.constant';
import type { IDesktopEnvironment } from '@genfeedai/contracts/desktop';
import { describeComputer } from './desktop-device.service';
import {
  assertCredentialStorageAvailable,
  decryptCredential,
  encryptCredential,
  isCredentialStorageAvailable,
} from './secure-storage.util';
import {
  type ConfirmedDesktopSession,
  checkDesktopSession,
  type DesktopSessionCheck,
} from './session-check.util';
import {
  deserializeSession,
  type IDesktopSession,
  type IDesktopSessionCookie,
  isOptionalString,
  parseSessionCookie,
  SESSION_COOKIE_NAMES,
  serializeSession,
} from './session-record.util';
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
    [
      'Invalid desktop authorization code',
      'Invalid desktop authorization state',
      'Invalid desktop authorization verifier',
      'Expired desktop authorization code',
      'Better Auth is required to create a desktop session',
    ].includes(detail)
  ) {
    return detail;
  }

  return `Genfeed could not finish desktop sign-in (HTTP ${status}). Try again.`;
};

/** A sign-in waits longer than a check: giving up costs the one-time code. */
const CODE_EXCHANGE_TIMEOUT_MS = 20_000;

type DesktopLog = (level: 'error' | 'info', message: string) => void;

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
    } catch {
      process.stderr.write(
        `[desktop] failed to install Better Auth session cookie ${describeCookieAttempt(details)}\n`,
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
      } catch {
        process.stderr.write(
          `[desktop] failed to roll back session cookie replacement\n`,
        );
      }

      throw error;
    }

    this.isSessionUnconfirmed = false;
    return session;
  }

  /** Ends the login. `reason` is logged, so it must not carry a secret. */
  clearSession(reason: string, { revoke = true } = {}): Promise<void> {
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
      if (previousSession && revoke) {
        const confirmed = await fetch(
          `${this.environment.apiEndpoint}/auth/desktop/sign-out`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${previousSession.token}` },
            redirect: 'error',
            signal: AbortSignal.timeout(3_000),
          },
        )
          .then((response) => response.status === 204)
          .catch(() => false);
        if (!confirmed)
          this.log(
            'error',
            'Desktop key revocation unconfirmed. Revoke the key in settings.',
          );
      }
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
            'User-Agent': `${APP_USER_AGENT.DESKTOP}${describeComputer()}`,
          },
          method: 'POST',
          signal: AbortSignal.timeout(CODE_EXCHANGE_TIMEOUT_MS),
        },
      );

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        process.stderr.write(
          `[desktop] auth exchange failed: ${response.status}\n`,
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
    } catch {
      this.log('error', 'desktop login kept without its cookie');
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
    } catch {
      this.log('error', 'desktop login kept without its renewal');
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
        const pendingAuth = this.getPendingAuth();
        if (state && pendingAuth && safeEqual(pendingAuth.state, state)) {
          this.clearPendingAuth();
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
