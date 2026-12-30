import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IDesktopEnvironment } from '@genfeedai/contracts/desktop';
import type { DesktopCookieStore } from './session.service';
import type { DesktopKeyValueStore } from './store.service';
import {
  electronMockState,
  resetElectronMockState,
} from './test-support/electron.mock';

const { describeComputer } = await import('./desktop-device.service');
const { DesktopSessionService } = await import('./session.service');
const { ALLOW_PLAINTEXT_STORAGE_ENV } = await import('./secure-storage.util');

const encryptForTest = (value: string): string =>
  Buffer.from(value, 'utf8').toString('base64');
const decryptForTest = (value: string | undefined): string =>
  Buffer.from(value ?? '', 'base64').toString('utf8');
const setKeychainAvailable = (isAvailable: boolean): void => {
  electronMockState.safeStorage.isEncryptionAvailable = () => isAvailable;
};

const APP_ORIGIN = 'http://127.0.0.1:3230';
const SESSION_STORAGE_KEY = 'desktop.session';
const TEST_ENVIRONMENT: IDesktopEnvironment = {
  apiEndpoint: 'https://api.genfeed.ai/v1',
  appEndpoint: APP_ORIGIN,
  appName: 'desktop',
  appPort: 3230,
  authEndpoint: 'https://app.genfeed.ai/oauth/cli',
  cdnUrl: 'https://cdn.genfeed.ai',
  mcpEndpoint: 'https://mcp.genfeed.ai/mcp',
  serverId: 'cloud',
  serverKind: 'cloud',
  wsEndpoint: 'https://notifications.genfeed.ai',
};
const VALID_COOKIE = {
  cookieName: 'better-auth.session_token',
  cookieValue: 'token.signature',
  expiresAt: '2099-09-04T12:00:00.000Z',
  httpOnly: true,
  path: '/',
  sameSite: 'lax',
  secure: false,
} as const;

type CookieRemoveCall = Parameters<DesktopCookieStore['remove']>;
type CookieSetDetails = Parameters<DesktopCookieStore['set']>[0];

interface CookieMock {
  cookies: DesktopCookieStore;
  jar: Map<string, string>;
  removeCalls: CookieRemoveCall[];
  setCalls: CookieSetDetails[];
}

type KvMock = DesktopKeyValueStore & {
  values: Map<string, string>;
};

const createKvMock = (): KvMock => {
  const values = new Map<string, string>();

  return {
    deleteValue: async (key: string) => {
      values.delete(key);
    },
    getValue: async (key: string) => values.get(key) ?? null,
    getValueSync: (key: string) => values.get(key) ?? null,
    setValue: async (key: string, value: string) => {
      values.set(key, value);
    },
    setValueSync: (key: string, value: string) => {
      values.set(key, value);
    },
    values,
  } as unknown as KvMock;
};

const createCookieMock = (): CookieMock => {
  const removeCalls: CookieRemoveCall[] = [];
  const setCalls: CookieSetDetails[] = [];
  // Mirrors a real cookie jar: `get` only returns what `set` actually retained,
  // so a jar that silently drops the cookie is expressible in tests.
  const jar = new Map<string, string>();

  return {
    cookies: {
      get: async ({ name }: { name: string; url: string }) => {
        const value = jar.get(name);

        return value === undefined ? [] : [{ name, value }];
      },
      remove: async (...args: CookieRemoveCall) => {
        removeCalls.push(args);
        jar.delete(args[1]);
      },
      set: async (details: CookieSetDetails) => {
        setCalls.push(details);
        jar.set(details.name, details.value);
      },
    },
    jar,
    removeCalls,
    setCalls,
  };
};

const ignoreLog = (): void => {};

const createSessionService = (
  kvService: KvMock,
  cookieMock: CookieMock,
  logs: string[] = [],
) =>
  new DesktopSessionService(
    kvService,
    TEST_ENVIRONMENT,
    APP_ORIGIN,
    cookieMock.cookies,
    (_level, message) => {
      logs.push(message);
    },
  );

const createSession = () => ({
  issuedAt: '2026-08-05T12:00:00.000Z',
  sessionCookie: VALID_COOKIE,
  token: 'gf_desktop_key',
  userEmail: 'desktop@example.com',
  userId: 'user-123',
  userName: 'Desktop User',
});

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json' },
    status,
  });

const WHOAMI_USER = {
  email: 'desktop@example.com',
  id: 'user-123',
  name: 'Desktop User',
};

type StubAnswer = () => Promise<Response> | Response;

/** Both questions the desktop asks about a stored login, answered as valid. */
const stubSessionApi = ({
  webSession = () =>
    jsonResponse({ session: { expiresAt: VALID_COOKIE.expiresAt } }),
  whoami = () => jsonResponse({ data: { user: WHOAMI_USER } }),
}: {
  webSession?: StubAnswer;
  whoami?: StubAnswer;
} = {}): void => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input));
    if (pathname === '/v1/auth/whoami') return whoami();
    if (pathname === '/v1/auth/get-session') return webSession();
    throw new Error(`Unexpected request: ${pathname}`);
  }) as typeof fetch;
};

describe('DesktopSessionService', () => {
  const originalFetch = globalThis.fetch;
  let cookieMock: CookieMock;
  let kvService: KvMock;

  beforeEach(() => {
    cookieMock = createCookieMock();
    kvService = createKvMock();
    stubSessionApi();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env[ALLOW_PLAINTEXT_STORAGE_ENV];
    resetElectronMockState();
  });

  it('builds a desktop-specific PKCE OAuth URL', () => {
    const service = createSessionService(kvService, cookieMock);
    const loginUrl = new URL(service.getLoginUrl());

    expect(loginUrl.origin).toBe('https://app.genfeed.ai');
    expect(loginUrl.pathname).toBe('/oauth/cli');
    expect(loginUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(loginUrl.searchParams.get('desktop')).toBe('1');
    expect(loginUrl.searchParams.get('return_to')).toBe(
      'genfeedai-desktop://auth',
    );
  });

  it('persists the cookie descriptor and re-applies it on restart', async () => {
    const firstService = createSessionService(kvService, cookieMock);
    await firstService.setSession(createSession());

    expect(kvService.values.get(SESSION_STORAGE_KEY)).not.toContain(
      'better-auth.session_token',
    );
    expect(decryptForTest(kvService.values.get(SESSION_STORAGE_KEY))).toContain(
      'better-auth.session_token',
    );
    expect(cookieMock.setCalls[0]).toMatchObject({
      expirationDate: Math.floor(Date.parse(VALID_COOKIE.expiresAt) / 1_000),
      httpOnly: true,
      name: VALID_COOKIE.cookieName,
      path: '/',
      sameSite: 'lax',
      secure: false,
      url: APP_ORIGIN,
      value: VALID_COOKIE.cookieValue,
    });

    const restartCookieMock = createCookieMock();
    const restartedService = createSessionService(kvService, restartCookieMock);
    stubSessionApi();

    await expect(restartedService.validateStoredSession()).resolves.toEqual(
      createSession(),
    );
    expect(restartCookieMock.setCalls).toHaveLength(1);
    expect(restartCookieMock.setCalls[0]?.url).toBe(APP_ORIGIN);
  });

  it('serves cached sessions from memory without re-decrypting and updates on clear', async () => {
    const service = createSessionService(kvService, cookieMock);
    const session = createSession();
    await service.setSession(session);

    const originalDecryptString = electronMockState.safeStorage.decryptString;
    // If getSession() hit safeStorage.decryptString again it would throw and discard the session.
    electronMockState.safeStorage.decryptString = () => {
      throw new Error('keychain should not be re-queried for cached session');
    };

    try {
      expect(service.getSession()).toEqual(session);

      await service.clearSession('test sign-out');
      expect(service.getSession()).toBeNull();
    } finally {
      electronMockState.safeStorage.decryptString = originalDecryptString;
    }
  });

  it('skips disk rewrite when whoami metadata is unchanged, and updates it when metadata changes', async () => {
    const firstService = createSessionService(kvService, cookieMock);
    await firstService.setSession(createSession());

    const unchangedStore = createKvMock();
    unchangedStore.values.set(
      SESSION_STORAGE_KEY,
      kvService.values.get(SESSION_STORAGE_KEY) as string,
    );
    let unchangedWriteHappened = false;
    unchangedStore.setValue = async () => {
      unchangedWriteHappened = true;
    };
    stubSessionApi();

    const unchangedService = createSessionService(
      unchangedStore,
      createCookieMock(),
    );
    await expect(unchangedService.validateStoredSession()).resolves.toEqual(
      createSession(),
    );
    expect(unchangedWriteHappened).toBe(false);

    stubSessionApi({
      whoami: () =>
        jsonResponse({
          data: {
            user: {
              email: 'renamed@example.com',
              id: 'user-123',
              name: 'Renamed User',
            },
          },
        }),
    });

    const updatedCookieMock = createCookieMock();
    const updatedService = createSessionService(kvService, updatedCookieMock);
    await expect(updatedService.validateStoredSession()).resolves.toEqual({
      ...createSession(),
      userEmail: 'renamed@example.com',
      userName: 'Renamed User',
    });
    expect(updatedCookieMock.setCalls).toHaveLength(1);
    expect(updatedService.getSession()?.userName).toBe('Renamed User');
  });

  it('installs a __Secure- prefixed cookie on the loopback origin unrenamed', async () => {
    const service = createSessionService(kvService, cookieMock);
    const secureSession = {
      ...createSession(),
      sessionCookie: {
        ...VALID_COOKIE,
        cookieName: '__Secure-better-auth.session_token',
        secure: true,
      },
    };

    await service.setSession(secureSession);

    expect(cookieMock.setCalls[0]).toMatchObject({
      name: '__Secure-better-auth.session_token',
      secure: true,
      url: APP_ORIGIN,
    });
    expect(cookieMock.jar.get('__Secure-better-auth.session_token')).toBe(
      VALID_COOKIE.cookieValue,
    );
  });

  it('fails loudly when the cookie jar silently drops the session cookie', async () => {
    // `set` resolves but retains nothing — the exact failure mode that would
    // otherwise leave the renderer unauthenticated with no error surfaced.
    cookieMock.cookies.set = async (details: CookieSetDetails) => {
      cookieMock.setCalls.push(details);
    };
    const service = createSessionService(kvService, cookieMock);

    await expect(service.setSession(createSession())).rejects.toThrow(
      /not retained by the cookie jar.*name=better-auth\.session_token.*url=http:\/\/127\.0\.0\.1:3230/s,
    );
    expect(kvService.values.has(SESSION_STORAGE_KEY)).toBe(false);
  });

  describe('checking a stored login', () => {
    const storeSession = (session: object = createSession()): void => {
      kvService.values.set(
        SESSION_STORAGE_KEY,
        encryptForTest(JSON.stringify(session)),
      );
    };
    const failWith =
      (error: Error): StubAnswer =>
      () => {
        throw error;
      };
    const timeout = new DOMException('Timed out', 'TimeoutError');
    const offline = new TypeError('fetch failed', {
      cause: { code: 'ENOTFOUND' },
    });

    const outages: [string, string, Parameters<typeof stubSessionApi>[0]][] = [
      [
        'an API key check that times out',
        'API key check failed (TimeoutError)',
        { whoami: failWith(timeout) },
      ],
      [
        'no network',
        'API key check failed (ENOTFOUND)',
        { webSession: failWith(offline), whoami: failWith(offline) },
      ],
      [
        'a server error',
        'API key check failed (HTTP 503)',
        { whoami: () => jsonResponse({}, 503) },
      ],
      [
        'a rate limit',
        'API key check failed (HTTP 429)',
        { whoami: () => jsonResponse({}, 429) },
      ],
      [
        'an HTML page from a captive portal',
        'API key check failed (SyntaxError)',
        { whoami: () => new Response('<html></html>') },
      ],
      [
        'a web session check that fails',
        'web session check failed (HTTP 500)',
        { webSession: () => jsonResponse({}, 500) },
      ],
      [
        'a server without a web session endpoint',
        'web session check failed (HTTP 404)',
        { webSession: () => jsonResponse({}, 404) },
      ],
    ];

    for (const [name, reason, answers] of outages) {
      it(`keeps the login and its cookie through ${name}`, async () => {
        storeSession();
        stubSessionApi(answers);
        const logs: string[] = [];
        const service = createSessionService(kvService, cookieMock, logs);

        await expect(service.validateStoredSession()).resolves.toEqual(
          createSession(),
        );

        expect(service.hasUnconfirmedSession).toBe(true);
        expect(service.getSession()).toEqual(createSession());
        expect(cookieMock.jar.get(VALID_COOKIE.cookieName)).toBe(
          VALID_COOKIE.cookieValue,
        );
        expect(logs).toEqual([`desktop login kept: ${reason}`]);
      });
    }

    const rejections: [string, string, Parameters<typeof stubSessionApi>[0]][] =
      [
        [
          'the API key is revoked',
          'API key rejected (HTTP 401)',
          { whoami: () => jsonResponse({}, 401) },
        ],
        [
          'the web session is revoked',
          'web session was revoked or has expired',
          { webSession: () => jsonResponse(null) },
        ],
        [
          'the web session is revoked and the other check fails',
          'web session was revoked or has expired',
          {
            webSession: () => jsonResponse(null),
            whoami: failWith(offline),
          },
        ],
      ];

    for (const [name, reason, answers] of rejections) {
      it(`signs out and logs why when ${name}`, async () => {
        storeSession();
        cookieMock.jar.set(VALID_COOKIE.cookieName, VALID_COOKIE.cookieValue);
        stubSessionApi(answers);
        const logs: string[] = [];
        const service = createSessionService(kvService, cookieMock, logs);

        await expect(service.validateStoredSession()).resolves.toBeNull();

        expect(service.hasUnconfirmedSession).toBe(false);
        expect(kvService.values.has(SESSION_STORAGE_KEY)).toBe(false);
        expect(cookieMock.jar.size).toBe(0);
        expect(logs).toEqual([`desktop signed out: ${reason}`]);
      });
    }

    it('stores the renewed expiry so the login outlives its first 7 days', async () => {
      const renewedExpiry = '2099-09-11T12:00:00.000Z';
      storeSession();
      stubSessionApi({
        webSession: () =>
          jsonResponse({ session: { expiresAt: renewedExpiry } }),
      });

      await createSessionService(kvService, cookieMock).validateStoredSession();

      expect(
        createSessionService(kvService, cookieMock).getSession()?.sessionCookie
          .expiresAt,
      ).toBe(renewedExpiry);
      expect(cookieMock.setCalls.at(-1)).toMatchObject({
        expirationDate: Date.parse(renewedExpiry) / 1_000,
        value: VALID_COOKIE.cookieValue,
      });
    });

    it('asks the server about a past stored expiry, and recovers after an outage', async () => {
      storeSession({
        ...createSession(),
        sessionCookie: {
          ...VALID_COOKIE,
          expiresAt: '2020-01-01T00:00:00.000Z',
        },
      });
      const service = createSessionService(kvService, cookieMock);

      stubSessionApi({
        webSession: failWith(offline),
        whoami: failWith(offline),
      });
      expect(await service.validateStoredSession()).not.toBeNull();
      expect(service.hasUnconfirmedSession).toBe(true);

      stubSessionApi();
      await expect(service.validateStoredSession()).resolves.toEqual(
        createSession(),
      );
      expect(service.hasUnconfirmedSession).toBe(false);
      expect(cookieMock.jar.get(VALID_COOKIE.cookieName)).toBe(
        VALID_COOKIE.cookieValue,
      );
    });

    it('keeps the login when the cookie jar refuses its cookie', async () => {
      storeSession();
      stubSessionApi();
      cookieMock.cookies.set = async () => {
        throw new Error('cookie store unavailable');
      };
      const service = createSessionService(kvService, cookieMock);

      await expect(service.validateStoredSession()).resolves.toEqual(
        createSession(),
      );
      expect(kvService.values.has(SESSION_STORAGE_KEY)).toBe(true);
    });

    it('keeps a stored login the keychain refuses to read for one launch', async () => {
      storeSession();
      const stored = kvService.values.get(SESSION_STORAGE_KEY);
      const { decryptString } = electronMockState.safeStorage;
      electronMockState.safeStorage.decryptString = () => {
        throw new Error('keychain refused');
      };
      const logs: string[] = [];

      await expect(
        createSessionService(
          kvService,
          cookieMock,
          logs,
        ).validateStoredSession(),
      ).resolves.toBeNull();

      electronMockState.safeStorage.decryptString = decryptString;
      expect(kvService.values.get(SESSION_STORAGE_KEY)).toBe(stored);
      expect(logs).toEqual(['desktop login could not be read; it was kept']);
      expect(createSessionService(kvService, cookieMock).getSession()).toEqual(
        createSession(),
      );
    });

    it('never undoes a sign-out or new sign-in that happens during a check', async () => {
      for (const outcome of ['valid', 'rejected'] as const) {
        for (const next of ['signed-out', 'new-login'] as const) {
          storeSession();
          let release: () => void = () => {};
          const gate = new Promise<void>((resolve) => {
            release = resolve;
          });
          stubSessionApi({
            whoami: async () => {
              await gate;
              return outcome === 'valid'
                ? jsonResponse({ data: { user: WHOAMI_USER } })
                : jsonResponse({}, 401);
            },
          });
          const service = createSessionService(kvService, cookieMock);
          const newSession = { ...createSession(), token: 'gf_new_key' };
          const check = service.validateStoredSession();

          if (next === 'new-login') {
            await service.setSession(newSession);
          } else {
            await service.clearSession('test sign-out');
          }
          release();

          const expected = next === 'new-login' ? newSession : null;
          expect(await check).toEqual(expected);
          expect(service.getSession()).toEqual(expected);
        }
      }
    });
  });

  it('keeps the previous login when a new sign-in cannot be stored', async () => {
    const service = createSessionService(kvService, cookieMock);
    await service.setSession(createSession());
    const { setValue } = kvService;
    kvService.setValue = async () => {
      kvService.setValue = setValue;
      throw new Error('disk full');
    };

    await expect(
      service.setSession({
        ...createSession(),
        sessionCookie: { ...VALID_COOKIE, cookieValue: 'new.signature' },
        token: 'gf_new_key',
      }),
    ).rejects.toThrow('disk full');

    expect(service.getSession()).toEqual(createSession());
    expect(cookieMock.jar.get(VALID_COOKIE.cookieName)).toBe(
      VALID_COOKIE.cookieValue,
    );
  });

  it('signs out only the current computer using its bearer key', async () => {
    const service = createSessionService(kvService, cookieMock);
    await service.setSession(createSession());
    const keys = new Set([createSession().token, 'gf_other']);
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      if (
        String(input) ===
          `${TEST_ENVIRONMENT.apiEndpoint}/auth/desktop/sign-out` &&
        init?.method === 'POST' &&
        !init.body
      ) {
        keys.delete(
          new Headers(init.headers).get('authorization')?.slice(7) ?? '',
        );
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    await service.clearSession('the user signed out');
    expect([...keys]).toEqual(['gf_other']);
    expect(service.getSession()).toBeNull();
    expect(cookieMock.jar.size).toBe(0);
  });

  it('forgets credentials offline and logs only an unconfirmed revocation', async () => {
    const logs: string[] = [];
    const service = createSessionService(kvService, cookieMock, logs);
    await service.setSession(createSession());
    globalThis.fetch = (async () => {
      throw new Error(createSession().token);
    }) as unknown as typeof fetch;
    await service.clearSession('the user signed out');
    expect(service.getSession()).toBeNull();
    expect(cookieMock.jar.size).toBe(0);
    expect(logs.join(' ')).toContain('revocation unconfirmed');
    expect(logs.join(' ')).not.toContain(createSession().token);
  });

  it('keeps an exchange response out of diagnostics and telemetry', async () => {
    const service = createSessionService(kvService, cookieMock);
    service.getLoginUrl();
    const callback = service.buildCallbackUrlFromPaste('desktop-code');
    globalThis.fetch = (async () =>
      jsonResponse(
        { errors: [{ detail: `Invalid desktop ${createSession().token}` }] },
        400,
      )) as typeof fetch;
    const write = process.stderr.write;
    let stderr = '';
    try {
      process.stderr.write = (chunk) => {
        stderr += String(chunk);
        return true;
      };
      const result = await service.handleCallback(callback ?? '');
      expect(result.isOk).toBe(false);
      expect(stderr + JSON.stringify(result)).not.toContain(
        createSession().token,
      );
    } finally {
      process.stderr.write = write;
    }
  });

  it('never logs an exception containing a signed cookie', async () => {
    const logs: string[] = [];
    const service = createSessionService(kvService, cookieMock, logs);
    await service.setSession(createSession());
    cookieMock.cookies.get = async () => {
      throw new Error(VALID_COOKIE.cookieValue);
    };
    stubSessionApi();
    await service.validateStoredSession();
    expect(logs.join(' ')).not.toContain(VALID_COOKIE.cookieValue);
  });

  it('clears both the shell cookie and API key on sign-out', async () => {
    const service = createSessionService(kvService, cookieMock);
    await service.setSession(createSession());

    await service.clearSession('test sign-out');

    expect(kvService.values.has(SESSION_STORAGE_KEY)).toBe(false);
    expect(cookieMock.removeCalls).toEqual([
      [APP_ORIGIN, VALID_COOKIE.cookieName],
    ]);
  });

  it('restores the API key if cookie removal fails during sign-out', async () => {
    cookieMock.cookies.remove = async () => {
      throw new Error('cookie store unavailable');
    };
    const service = createSessionService(kvService, cookieMock);
    await service.setSession(createSession());

    await expect(service.clearSession('test sign-out')).rejects.toThrow(
      'cookie store unavailable',
    );
    expect(service.getSession()).toEqual(createSession());
  });

  it('exchanges a PKCE code and persists the exact signed cookie', async () => {
    const service = createSessionService(kvService, cookieMock);
    const loginUrl = new URL(service.getLoginUrl());
    const state = loginUrl.searchParams.get('state');

    if (!state) {
      throw new Error('Expected login URL state');
    }

    let userAgent: string | null = null;
    globalThis.fetch = (async (
      _input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      userAgent = new Headers(init?.headers).get('User-Agent');
      return new Response(
        JSON.stringify({
          issuedAt: '2026-08-05T12:00:00.000Z',
          session: VALID_COOKIE,
          token: 'gf_desktop_key',
          userEmail: 'desktop@example.com',
          userId: 'user-123',
          userName: 'Desktop User',
        }),
        {
          headers: { 'content-type': 'application/json' },
          status: init?.method === 'POST' ? 200 : 500,
        },
      );
    }) as typeof fetch;

    await expect(
      service.handleCallback(
        `genfeedai-desktop://auth?code=desktop-code&state=${state}`,
      ),
    ).resolves.toEqual({
      isOk: true,
      session: createSession(),
    });
    expect(cookieMock.setCalls[0]?.value).toBe('token.signature');
    // Names this computer in the person's list of devices, never by hostname.
    expect(userAgent).toBe(`Genfeed Desktop on ${describeComputer()}`);
  });

  it('treats a 2xx exchange without a session descriptor as recoverable', async () => {
    const service = createSessionService(kvService, cookieMock);
    const loginUrl = new URL(service.getLoginUrl());
    const state = loginUrl.searchParams.get('state');

    if (!state) {
      throw new Error('Expected login URL state');
    }

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          issuedAt: '2026-08-05T12:00:00.000Z',
          token: 'gf_desktop_key',
          userId: 'user-123',
        }),
        {
          headers: { 'content-type': 'application/json' },
          status: 200,
        },
      )) as typeof fetch;

    await expect(
      service.handleCallback(
        `genfeedai-desktop://auth?code=desktop-code&state=${state}`,
      ),
    ).resolves.toMatchObject({
      error: { code: 'session-cookie-unavailable' },
      isOk: false,
    });
    expect(kvService.values.has(SESSION_STORAGE_KEY)).toBe(false);
    expect(cookieMock.setCalls).toEqual([]);
  });

  it('builds a PKCE callback URL from a pasted authorize code', () => {
    const service = createSessionService(kvService, cookieMock);
    const loginUrl = new URL(service.getLoginUrl());
    const state = loginUrl.searchParams.get('state');

    if (!state) {
      throw new Error('Expected login URL state');
    }

    expect(service.buildCallbackUrlFromPaste('desktop-code')).toBe(
      `genfeedai-desktop://auth?code=desktop-code&state=${state}`,
    );
    expect(
      service.buildCallbackUrlFromPaste(
        `genfeedai-desktop://auth?code=desktop-code&state=${state}`,
      ),
    ).toBe(`genfeedai-desktop://auth?code=desktop-code&state=${state}`);
    expect(service.buildCallbackUrlFromPaste('https://evil.example/x')).toBe(
      null,
    );
    expect(service.buildCallbackUrlFromPaste('')).toBe(null);
  });

  it('does not accept a pasted code before sign-in starts', () => {
    const service = createSessionService(kvService, cookieMock);

    expect(service.buildCallbackUrlFromPaste('desktop-code')).toBe(null);
  });

  it('restores a pending PKCE paste after the process restarts', () => {
    const firstService = createSessionService(kvService, cookieMock);
    const loginUrl = new URL(firstService.getLoginUrl());
    const state = loginUrl.searchParams.get('state');

    if (!state) {
      throw new Error('Expected login URL state');
    }

    const restartedService = createSessionService(kvService, cookieMock);

    expect(restartedService.buildCallbackUrlFromPaste('desktop-code')).toBe(
      `genfeedai-desktop://auth?code=desktop-code&state=${state}`,
    );
  });

  it('ends a sign-in cancelled in the browser, even after a restart', async () => {
    const state = new URL(
      createSessionService(kvService, cookieMock).getLoginUrl(),
    ).searchParams.get('state');
    const restarted = createSessionService(kvService, cookieMock);

    await expect(
      restarted.handleCallback(
        `genfeedai-desktop://auth?error=access_denied&state=${state}`,
      ),
    ).resolves.toMatchObject({ isOk: false });

    expect(
      createSessionService(kvService, cookieMock).buildCallbackUrlFromPaste(
        'desktop-code',
      ),
    ).toBe(null);
  });

  it('gives up on a code exchange the server never answers', async () => {
    const service = createSessionService(kvService, cookieMock);
    const state = new URL(service.getLoginUrl()).searchParams.get('state');
    const originalTimeout = AbortSignal.timeout;
    AbortSignal.timeout = () =>
      AbortSignal.abort(new DOMException('Timed out', 'TimeoutError'));
    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
      init?.signal?.aborted
        ? Promise.reject(init.signal.reason)
        : new Promise<Response>(() => undefined)) as typeof fetch;

    try {
      await expect(
        service.handleCallback(
          `genfeedai-desktop://auth?code=desktop-code&state=${state}`,
        ),
      ).resolves.toMatchObject({ isOk: false });
    } finally {
      AbortSignal.timeout = originalTimeout;
    }
  });

  it('exchanges a pasted authorize code', async () => {
    const service = createSessionService(kvService, cookieMock);
    service.getLoginUrl();

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) =>
      new Response(
        JSON.stringify({
          issuedAt: '2026-08-05T12:00:00.000Z',
          session: VALID_COOKIE,
          token: 'gf_desktop_key',
          userEmail: 'desktop@example.com',
          userId: 'user-123',
          userName: 'Desktop User',
        }),
        {
          headers: { 'content-type': 'application/json' },
          status: init?.method === 'POST' ? 200 : 500,
        },
      )) as typeof fetch;

    const callbackUrl = service.buildCallbackUrlFromPaste('desktop-code');

    if (!callbackUrl) {
      throw new Error('Expected a callback URL from the pasted code');
    }

    await expect(service.handleCallback(callbackUrl)).resolves.toEqual({
      isOk: true,
      session: createSession(),
    });
    expect(service.buildCallbackUrlFromPaste('desktop-code')).toBe(null);
  });

  describe('sign-in continuation (#6276)', () => {
    const CONSENT = '/oauth/consent?client_id=c1&state=s1';
    const exchangeResponse = () =>
      new Response(
        JSON.stringify({
          issuedAt: '2026-08-05T12:00:00.000Z',
          session: VALID_COOKIE,
          token: 'gf_desktop_key',
          userEmail: 'desktop@example.com',
          userId: 'user-123',
          userName: 'Desktop User',
        }),
        { headers: { 'content-type': 'application/json' }, status: 200 },
      );
    const stateOf = (loginUrl: string): string =>
      new URL(loginUrl).searchParams.get('state') ?? '';

    it('returns the continuation of the sign-in that completed, across a restart', async () => {
      const state = stateOf(
        createSessionService(kvService, cookieMock).getLoginUrl(CONSENT),
      );
      const restarted = createSessionService(kvService, cookieMock);
      globalThis.fetch = (async () => exchangeResponse()) as typeof fetch;

      await expect(
        restarted.handleCallback(
          `genfeedai-desktop://auth?code=desktop-code&state=${state}`,
        ),
      ).resolves.toEqual({
        continuation: CONSENT,
        isOk: true,
        session: createSession(),
      });
    });

    it('keeps a newer sign-in and its destination when an older callback lands', async () => {
      const service = createSessionService(kvService, cookieMock);
      const olderState = stateOf(service.getLoginUrl('/older/~/workspace'));
      let releaseExchange: () => void = () => {};
      const exchangeGate = new Promise<void>((resolve) => {
        releaseExchange = resolve;
      });
      globalThis.fetch = (async () => {
        await exchangeGate;
        return exchangeResponse();
      }) as typeof fetch;

      const olderCallback = service.handleCallback(
        `genfeedai-desktop://auth?code=older-code&state=${olderState}`,
      );
      const newerState = stateOf(service.getLoginUrl(CONSENT));
      releaseExchange();

      const result = await olderCallback;
      expect(result.isOk && result.continuation).toBe('/older/~/workspace');
      // The newer attempt is still pending, so its pasted code still works.
      expect(service.buildCallbackUrlFromPaste('newer-code')).toBe(
        `genfeedai-desktop://auth?code=newer-code&state=${newerState}`,
      );
    });

    it('ignores a continuation that is not a product path', async () => {
      const service = createSessionService(kvService, cookieMock);
      const state = stateOf(service.getLoginUrl('https://evil.example/'));
      globalThis.fetch = (async () => exchangeResponse()) as typeof fetch;

      await expect(
        service.handleCallback(
          `genfeedai-desktop://auth?code=desktop-code&state=${state}`,
        ),
      ).resolves.toEqual({ isOk: true, session: createSession() });
    });
  });

  it('keeps pending PKCE after a 401 exchange so the same code can be retried', async () => {
    const service = createSessionService(kvService, cookieMock);
    service.getLoginUrl();

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          errors: [
            {
              code: '401',
              detail: 'No token provided',
              title: 'Unauthorized',
            },
          ],
        }),
        {
          headers: { 'content-type': 'application/json' },
          status: 401,
        },
      )) as typeof fetch;

    const callbackUrl = service.buildCallbackUrlFromPaste('desktop-code');

    if (!callbackUrl) {
      throw new Error('Expected a callback URL from the pasted code');
    }

    await expect(service.handleCallback(callbackUrl)).resolves.toMatchObject({
      error: {
        code: 'exchange-failed',
        message:
          'The Genfeed API blocked desktop sign-in as unauthorized. POST /auth/desktop/exchange must be public.',
      },
      isOk: false,
    });
    expect(service.buildCallbackUrlFromPaste('desktop-code')).toBe(callbackUrl);
  });

  it('surfaces expired-code details from a failed exchange', async () => {
    const service = createSessionService(kvService, cookieMock);
    service.getLoginUrl();

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          errors: [
            {
              code: '400',
              detail: 'Expired desktop authorization code',
              title: 'Bad Request',
            },
          ],
        }),
        {
          headers: { 'content-type': 'application/json' },
          status: 400,
        },
      )) as typeof fetch;

    const callbackUrl = service.buildCallbackUrlFromPaste('desktop-code');

    if (!callbackUrl) {
      throw new Error('Expected a callback URL from the pasted code');
    }

    await expect(service.handleCallback(callbackUrl)).resolves.toMatchObject({
      error: {
        code: 'exchange-failed',
        message: 'Expired desktop authorization code',
      },
      isOk: false,
    });
  });
});

describe('DesktopSessionService without an OS keychain', () => {
  let cookieMock: CookieMock;
  let kvService: KvMock;

  beforeEach(() => {
    cookieMock = createCookieMock();
    kvService = createKvMock();
    delete process.env[ALLOW_PLAINTEXT_STORAGE_ENV];
    setKeychainAvailable(false);
  });

  afterEach(() => {
    delete process.env[ALLOW_PLAINTEXT_STORAGE_ENV];
    resetElectronMockState();
  });

  it('refuses to store a session and leaves the cookie jar untouched', async () => {
    const service = createSessionService(kvService, cookieMock);

    await expect(service.setSession(createSession())).rejects.toThrow(
      'no OS keychain',
    );
    expect(kvService.values.has(SESSION_STORAGE_KEY)).toBe(false);
    expect(cookieMock.setCalls).toEqual([]);
  });

  it('refuses to start sign-in so no PKCE verifier is written in plaintext', () => {
    const service = createSessionService(kvService, cookieMock);

    expect(() => service.getLoginUrl()).toThrow('no OS keychain');
    expect(kvService.values.size).toBe(0);
  });

  it('does not read or delete a stored session it cannot decrypt', () => {
    kvService.values.set(SESSION_STORAGE_KEY, encryptForTest('{}'));
    const service = createSessionService(kvService, cookieMock);

    expect(service.getSession()).toBeNull();
    expect(kvService.values.has(SESSION_STORAGE_KEY)).toBe(true);
  });

  it('stores the session in plaintext only with the explicit opt-in', async () => {
    process.env[ALLOW_PLAINTEXT_STORAGE_ENV] = '1';
    const service = createSessionService(kvService, cookieMock);

    await service.setSession(createSession());

    expect(kvService.values.get(SESSION_STORAGE_KEY)).toContain(
      'better-auth.session_token',
    );
    expect(service.getSession()?.token).toBe('gf_desktop_key');
  });
});

describe('DesktopSessionService per-server isolation', () => {
  it('keeps each server session under its own key and detaches the shell cookie on switch', async () => {
    const kvService = createKvMock();
    const cookieMock = createCookieMock();
    const cloudService = createSessionService(kvService, cookieMock);
    const selfHostedService = new DesktopSessionService(
      kvService,
      {
        ...TEST_ENVIRONMENT,
        apiEndpoint: 'https://api.acme.dev/v1',
        serverId: 'self-hosted-0123456789abcdef',
        serverKind: 'self-hosted',
      },
      APP_ORIGIN,
      cookieMock.cookies,
      ignoreLog,
    );

    await cloudService.setSession(createSession());

    expect(kvService.values.has(SESSION_STORAGE_KEY)).toBe(true);
    expect(selfHostedService.getSession()).toBeNull();

    await selfHostedService.setSession({
      ...createSession(),
      token: 'gf_self_hosted_key',
      userId: 'user-self-hosted',
    });

    expect(
      kvService.values.has('desktop.session.self-hosted-0123456789abcdef'),
    ).toBe(true);
    expect(cloudService.getSession()?.token).toBe('gf_desktop_key');
    expect(selfHostedService.getSession()?.token).toBe('gf_self_hosted_key');

    await cloudService.detachShellCookie();

    expect(cookieMock.jar.size).toBe(0);
    // Detaching only clears the jar; both stored sessions survive a switch.
    expect(cloudService.getSession()).not.toBeNull();
    expect(selfHostedService.getSession()).not.toBeNull();
  });

  it('clears a stale shell cookie when the selected server has no session', async () => {
    const kvService = createKvMock();
    const cookieMock = createCookieMock();
    cookieMock.jar.set(VALID_COOKIE.cookieName, 'other-server-cookie');

    const service = new DesktopSessionService(
      kvService,
      { ...TEST_ENVIRONMENT, serverId: 'self-hosted-0123456789abcdef' },
      APP_ORIGIN,
      cookieMock.cookies,
      ignoreLog,
    );

    expect(await service.validateStoredSession()).toBeNull();
    expect(cookieMock.jar.size).toBe(0);
  });
});
