import { APP_USER_AGENT } from '@genfeedai/contracts/constants';
import type { IPhoneSignInClaim } from '@genfeedai/contracts/interfaces';
import * as Apple from 'expo-apple-authentication';
import { AuthRequest } from 'expo-auth-session';
import { randomUUID } from 'expo-crypto';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { API_URL } from '@/services/api/base-http.service';

const SET_COOKIE_SEPARATOR_PATTERN = /,(?=\s*[^;,=]+=[^;,]+)/;

const AUTH_BASE_URL = `${API_URL.replace(/\/$/, '').replace(/\/v1$/, '')}/v1/auth`;
const SESSION_COOKIE_KEY = 'genfeed.better-auth.session-cookie';
const USER_KEY = 'genfeed.better-auth.user';
const COMPUTER_CODE_PATTERN = /^genfeed:\/\/login#([A-Za-z0-9_-]{43})$/;
const NOT_HEADER_TEXT_PATTERN = /[^\x20-\x7e]/g;
const COMPUTER_POLL_MS = 2_000;
/** Names this phone in the person's list of signed-in devices. */
const USER_AGENT = `${APP_USER_AGENT.PHONE}${Device.modelName ?? ''}`.replace(
  NOT_HEADER_TEXT_PATTERN,
  '',
);
const COMPUTER_WAIT_MS = 130_000;

export interface MobileAuthUser {
  email: string | null;
  id: string;
  image: string | null;
  name: string | null;
  organizationId: string | null;
}

interface BetterAuthUserResponse {
  email?: string | null;
  id?: string;
  image?: string | null;
  name?: string | null;
}

interface BetterAuthSessionResponse {
  session?: {
    activeOrganizationId?: string | null;
  } | null;
  user?: BetterAuthUserResponse | null;
}

interface StoredSession {
  cookieHeader: string;
  user: MobileAuthUser;
}

interface IssuedSession {
  cookieName: string;
  cookieValue: string;
}

/** The API answered and refused, unlike a request that never arrived. */
export class AuthRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }

  /** Asking again gives the same answer; false when throttled or down. */
  get isFinal(): boolean {
    return this.status < 429;
  }
}

interface BetterAuthSignInResponse {
  user?: BetterAuthUserResponse | null;
}

function normalizeUser(
  data: BetterAuthUserResponse | null | undefined,
  organizationId: string | null = null,
): MobileAuthUser | null {
  if (!data?.id) {
    return null;
  }

  return {
    email: data.email ?? null,
    id: data.id,
    image: data.image ?? null,
    name: data.name ?? null,
    organizationId,
  };
}

function splitSetCookieHeader(value: string): string[] {
  return value
    .split(SET_COOKIE_SEPARATOR_PATTERN)
    .map((cookie) => cookie.trim())
    .filter(Boolean);
}

function getSetCookieValues(headers: Headers): string[] {
  const headerWithHelpers = headers as Headers & {
    getSetCookie?: () => string[];
    raw?: () => Record<string, string[] | undefined>;
  };
  const getSetCookie = headerWithHelpers.getSetCookie?.();
  if (getSetCookie?.length) {
    return getSetCookie;
  }

  const rawSetCookie = headerWithHelpers.raw?.()['set-cookie'];
  if (rawSetCookie?.length) {
    return rawSetCookie;
  }

  const header = headers.get('set-cookie') ?? headers.get('Set-Cookie');
  return header ? splitSetCookieHeader(header) : [];
}

function toCookieHeader(headers: Headers): string | null {
  const cookies = getSetCookieValues(headers)
    .map((cookie) => cookie.split(';')[0]?.trim())
    .filter((cookie): cookie is string => {
      return Boolean(cookie?.includes('better-auth.'));
    });

  return cookies.length > 0 ? cookies.join('; ') : null;
}

function getErrorMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    if (typeof record.message === 'string') {
      return record.message;
    }
    if (typeof record.error === 'string') {
      return record.error;
    }
  }
  return fallback;
}

async function parseResponse<T>(response: Response): Promise<T | null> {
  const text = await response.text();
  if (!text) {
    return null;
  }

  return JSON.parse(text) as T;
}

async function authFetch<T>(
  path: string,
  options: RequestInit & { cookieHeader?: string } = {},
): Promise<{ cookieHeader: string | null; data: T | null }> {
  const { cookieHeader, headers, ...requestOptions } = options;
  const response = await fetch(`${AUTH_BASE_URL}${path}`, {
    ...requestOptions,
    // This service sends the session cookie itself. With the default, iOS also
    // stores the cookie and Expo's fetch sends both in one header, which the
    // API refuses.
    credentials: 'omit',
    headers: {
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
      'Content-Type': 'application/json',
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      ...(cookieHeader && requestOptions.method === 'POST'
        ? { Origin: new URL(AUTH_BASE_URL).origin }
        : {}),
      ...headers,
    },
  });
  const data = await parseResponse<T>(response);

  if (!response.ok) {
    throw new AuthRequestError(
      getErrorMessage(data, `Auth request failed: ${response.status}`),
      response.status,
    );
  }

  return {
    cookieHeader: toCookieHeader(response.headers),
    data,
  };
}

export const mobileAuthService = {
  async clearStoredSession(): Promise<void> {
    await inStorageOrder(deleteSession);
  },

  async getJwt(cookieHeader: string): Promise<string | null> {
    const { data } = await authFetch<{ token?: string }>('/token', {
      cookieHeader,
      method: 'GET',
    });
    return data?.token ?? null;
  },

  async getStoredSession(): Promise<{
    cookieHeader: string | null;
    user: MobileAuthUser | null;
  }> {
    const [cookieHeader, storedUser] = await Promise.all([
      SecureStore.getItemAsync(SESSION_COOKIE_KEY),
      SecureStore.getItemAsync(USER_KEY),
    ]);

    return {
      cookieHeader,
      user: storedUser ? (JSON.parse(storedUser) as MobileAuthUser) : null,
    };
  },

  async refreshSession(
    cookieHeader: string,
    shouldPersist: () => boolean = () => true,
    signal?: AbortSignal,
  ): Promise<MobileAuthUser | null> {
    const { data } = await authFetch<BetterAuthSessionResponse>(
      '/get-session',
      {
        cookieHeader,
        method: 'GET',
        signal,
      },
    );
    const user = normalizeUser(
      data?.user,
      data?.session?.activeOrganizationId ?? null,
    );

    if (user) {
      await inStorageOrder(async () => {
        if (shouldPersist()) {
          await SecureStore.setItemAsync(USER_KEY, JSON.stringify(user));
        }
      });
    }

    return user;
  },

  async signInWithEmail(input: {
    email: string;
    password: string;
  }): Promise<{ cookieHeader: string; user: MobileAuthUser }> {
    return createSession('/sign-in/email', { ...input, rememberMe: true });
  },
  async signInWithApple() {
    const nonce = randomUUID();
    try {
      const credential = await Apple.signInAsync({
        nonce,
        requestedScopes: [
          Apple.AppleAuthenticationScope.EMAIL,
          Apple.AppleAuthenticationScope.FULL_NAME,
        ],
      });
      if (!credential.identityToken)
        throw new Error('Apple did not return an identity token.');
      const name = credential.fullName;
      return createSession('/sign-in/social', {
        provider: 'apple',
        idToken: {
          token: credential.identityToken,
          nonce,
          ...(name
            ? {
                user: {
                  name: {
                    firstName: name.givenName ?? '',
                    lastName: name.familyName ?? '',
                  },
                },
              }
            : {}),
        },
      });
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'ERR_REQUEST_CANCELED'
      )
        return null;
      throw error;
    }
  },

  async signInWithGoogle() {
    const request = new AuthRequest({
      clientId: 'genfeed-mobile',
      redirectUri: 'genfeed://auth',
      state: randomUUID(),
      usePKCE: true,
    });
    const discovery = {
      authorizationEndpoint: 'https://app.genfeed.ai/oauth/cli',
    };
    const config = await request.getAuthRequestConfigAsync();
    if (!config.codeChallenge || !request.codeVerifier)
      throw new Error('Could not start secure sign-in.');
    const params = new URLSearchParams({
      desktop: '1',
      return_to: request.redirectUri,
      state: request.state,
      code_challenge: config.codeChallenge,
      code_challenge_method: 'S256',
    });
    const url = new URL('https://app.genfeed.ai/login');
    url.searchParams.set('provider', 'google');
    url.searchParams.set('callbackUrl', `/oauth/cli?${params.toString()}`);
    const result = await request.promptAsync(discovery, {
      url: url.toString(),
    });
    if (result.type === 'cancel' || result.type === 'dismiss') return null;
    if (
      result.type !== 'success' ||
      result.params.state !== request.state ||
      !result.params.code ||
      result.url.split('?')[0] !== request.redirectUri
    )
      throw new Error('Invalid sign-in response. Try again.');
    const { data } = await authFetch<{
      session?: IssuedSession;
    }>('/desktop/exchange', {
      method: 'POST',
      body: JSON.stringify({
        code: result.params.code,
        codeVerifier: request.codeVerifier,
        state: request.state,
        mobileSession: true,
      }),
    });
    return storeIssuedSession(data?.session);
  },

  /** The one-time code in a scanned QR code, or null for any other QR code. */
  readComputerCode(scanned: string): string | null {
    return COMPUTER_CODE_PATTERN.exec(scanned)?.[1] ?? null;
  },

  /** Use the code up. The person then picks `number` on their computer. */
  async claimComputerCode(code: string): Promise<IPhoneSignInClaim> {
    const { data } = await authFetch<IPhoneSignInClaim>('/phone/scan', {
      method: 'POST',
      body: JSON.stringify({
        code,
        deviceName: Device.modelName ?? Device.deviceName ?? 'Phone',
      }),
    });
    if (!data) throw new Error('Missing sign-in number.');
    return data;
  },

  /**
   * Wait until the computer confirmed, then keep the session it allowed.
   * Resolves with null when `signal` stops the wait or another sign-in took
   * over (`isCurrent`); a session issued by then is ended, not stored.
   */
  async signInWithComputer(
    claim: IPhoneSignInClaim,
    signal: AbortSignal,
    isCurrent: () => boolean,
  ) {
    // The server ends the request; the timer only stops a phone that stays
    // offline or a request that never answers.
    const stop = new AbortController();
    const abort = () => stop.abort();
    const timer = setTimeout(abort, COMPUTER_WAIT_MS);
    signal.addEventListener('abort', abort);
    if (signal.aborted) abort();
    let session: IssuedSession | null = null;
    try {
      session = await collectComputerSession(claim, stop.signal);
      const stored =
        session &&
        (await storeIssuedSession(
          session,
          () => !stop.signal.aborted && isCurrent(),
          stop.signal,
        ));
      if (stored) return stored;
    } catch (error) {
      if (!stop.signal.aborted) throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
    if (session) {
      void authFetch('/sign-out', {
        cookieHeader: `${session.cookieName}=${session.cookieValue}`,
        method: 'POST',
      }).catch(() => null);
    }
    if (signal.aborted || !isCurrent()) return null;
    throw new Error('Nobody confirmed this phone in time.');
  },

  async signOut(cookieHeader: string | null): Promise<void> {
    if (cookieHeader) {
      await authFetch('/sign-out', {
        cookieHeader,
        method: 'POST',
      }).catch(() => null);
    }

    await this.clearStoredSession();
  },
};

let lastStorageStep: Promise<unknown> = Promise.resolve();

/** One change to the stored session at a time, so the newest one stays. */
function inStorageOrder<T>(step: () => Promise<T>): Promise<T> {
  const result = lastStorageStep.then(step);
  lastStorageStep = result.catch(() => null);
  return result;
}

async function deleteSession(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(SESSION_COOKIE_KEY),
    SecureStore.deleteItemAsync(USER_KEY),
  ]);
}

async function writeSession({
  cookieHeader,
  user,
}: StoredSession): Promise<void> {
  await Promise.all([
    SecureStore.setItemAsync(SESSION_COOKIE_KEY, cookieHeader),
    SecureStore.setItemAsync(USER_KEY, JSON.stringify(user)),
  ]);
}

/** Null when the sign-in was abandoned, also while its session was written. */
function persistSession(
  session: StoredSession,
  isCurrent: () => boolean,
): Promise<StoredSession | null> {
  return inStorageOrder(async () => {
    if (!isCurrent()) return null;
    await writeSession(session);
    if (isCurrent()) return session;
    await deleteSession();
    return null;
  });
}

async function collectComputerSession(
  { phoneSecret, requestId }: IPhoneSignInClaim,
  signal: AbortSignal,
): Promise<IssuedSession | null> {
  const body = JSON.stringify({ phoneSecret, requestId });
  while (!signal.aborted) {
    try {
      const { data } = await authFetch<{ session?: IssuedSession }>(
        '/phone/session',
        { body, method: 'POST', signal },
      );
      if (data?.session) return data.session;
    } catch (error) {
      // The computer cancelled, or the code ran out.
      if (error instanceof AuthRequestError && error.isFinal) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, COMPUTER_POLL_MS));
  }
  return null;
}

async function storeIssuedSession(
  session: IssuedSession | undefined,
  isCurrent: () => boolean = () => true,
  signal?: AbortSignal,
) {
  if (
    !session?.cookieValue ||
    ![
      'better-auth.session_token',
      '__Secure-better-auth.session_token',
    ].includes(session.cookieName)
  )
    throw new Error('Missing sign-in session.');
  const cookieHeader = `${session.cookieName}=${session.cookieValue}`;
  const user = await mobileAuthService.refreshSession(
    cookieHeader,
    () => false,
    signal,
  );
  if (!user) throw new Error('Your session expired. Try again.');
  return persistSession({ cookieHeader, user }, isCurrent);
}

async function createSession(path: string, body: Record<string, unknown>) {
  const { cookieHeader, data } = await authFetch<BetterAuthSignInResponse>(
    path,
    { method: 'POST', body: JSON.stringify(body) },
  );
  const user = normalizeUser(data?.user);

  if (!cookieHeader || !user) {
    throw new Error('Sign in did not return a usable Better Auth session.');
  }

  const session = { cookieHeader, user };
  await inStorageOrder(() => writeSession(session));
  return session;
}
