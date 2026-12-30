import * as Apple from 'expo-apple-authentication';
import * as SecureStore from 'expo-secure-store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mobileAuthService } from '@/services/auth.service';

const mockFetch = vi.fn();
global.fetch = mockFetch;

function mockJsonResponse(
  body: unknown,
  setCookie = 'better-auth.session_token=session-123; Path=/; HttpOnly',
) {
  mockFetch.mockResolvedValueOnce({
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'set-cookie' ? setCookie : null,
    },
    ok: true,
    text: () => Promise.resolve(JSON.stringify(body)),
  });
}

/**
 * The API behind Expo's iOS fetch: unless credentials are omitted, the phone
 * keeps each cookie and adds it to the header next to the one the app sets.
 */
function iosFetchAgainstApi() {
  const cookie = 'better-auth.session_token=session-123';
  let kept: string | null = null;
  return async (url: string, init: RequestInit) => {
    const usesPhoneCookies = init.credentials !== 'omit';
    const own = (init.headers as Record<string, string>).Cookie;
    const sent = [usesPhoneCookies ? kept : null, own].filter(Boolean).join();
    const isSignIn = url.includes('/sign-in/');
    if (isSignIn && usesPhoneCookies) kept = cookie;
    const body = isSignIn ? { user: { id: 'u1' } } : { token: 'jwt' };
    return {
      headers: { get: () => (isSignIn ? `${cookie}; Path=/; HttpOnly` : null) },
      ok: isSignIn || sent === cookie,
      status: 401,
      text: async () => JSON.stringify(body),
    };
  };
}

describe('mobileAuthService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockReset();
  });

  it('sends the Apple identity token with the same nonce and saves the server session', async () => {
    vi.mocked(Apple.signInAsync).mockResolvedValueOnce({
      identityToken: 'signed-token',
    } as Apple.AppleAuthenticationCredential);
    mockJsonResponse({ user: { id: 'u1' } });
    expect((await mobileAuthService.signInWithApple())?.user.id).toBe('u1');
    const nonce = vi.mocked(Apple.signInAsync).mock.calls[0][0]?.nonce;
    expect(nonce).toBeTruthy();
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({
      provider: 'apple',
      idToken: { token: 'signed-token', nonce },
    });
    expect(mockFetch.mock.calls[0][0]).toMatch(/sign-in\/social$/);
    // The person finds this phone by name in their list of devices.
    expect(mockFetch.mock.calls[0][1].headers['User-Agent']).toBe(
      'Genfeed app on iPhone 17',
    );
  });
  it.each([
    [
      'email',
      () =>
        mobileAuthService.signInWithEmail({ email: 'a@b.co', password: 'pw' }),
    ],
    [
      'Apple',
      () => {
        vi.mocked(Apple.signInAsync).mockResolvedValueOnce({
          identityToken: 'signed-token',
        } as Apple.AppleAuthenticationCredential);
        return mobileAuthService.signInWithApple();
      },
    ],
  ])('stays signed in on iPhone after %s sign-in', async (_name, signIn) => {
    mockFetch.mockImplementation(iosFetchAgainstApi());
    const session = await signIn();
    expect(await mobileAuthService.getJwt(session?.cookieHeader ?? '')).toBe(
      'jwt',
    );
  });
  it('leaves the session alone when Apple is canceled', async () => {
    vi.mocked(Apple.signInAsync).mockRejectedValueOnce({
      code: 'ERR_REQUEST_CANCELED',
    });
    expect(await mobileAuthService.signInWithApple()).toBeNull();
    expect(mockFetch).not.toHaveBeenCalled();
  });
  it('exchanges the matching browser code and persists a verified session', async () => {
    prompt.mockImplementationOnce(async (_discovery, { url }) => {
      const callback = new URL(url).searchParams.get('callbackUrl');
      expect(callback).toContain('code_challenge=challenge');
      expect(callback).not.toContain('private-verifier');
      return {
        type: 'success',
        params: { state: 'expected', code: 'once' },
        url: 'genfeed://auth?code=once&state=expected',
      };
    });
    mockJsonResponse({
      session: {
        cookieName: '__Secure-better-auth.session_token',
        cookieValue: 'signed',
      },
    });
    mockJsonResponse({ user: { id: 'u1' } });
    const result = await mobileAuthService.signInWithGoogle();
    expect(result?.user.id).toBe('u1');
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({
      mobileSession: true,
      code: 'once',
      codeVerifier: 'private-verifier',
      state: 'expected',
    });
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      'genfeed.better-auth.session-cookie',
      '__Secure-better-auth.session_token=signed',
    );
  });
  it('rejects a callback from another attempt before exchanging it', async () => {
    prompt.mockResolvedValueOnce({
      type: 'success',
      params: { code: 'once', state: 'other' },
      url: 'genfeed://auth?code=once',
    });
    await expect(mobileAuthService.signInWithGoogle()).rejects.toThrow(
      'Invalid sign-in',
    );
    expect(mockFetch).not.toHaveBeenCalled();
  });
  it('leaves the session alone on cancellation', async () => {
    prompt.mockResolvedValueOnce({ type: 'cancel' });
    expect(await mobileAuthService.signInWithGoogle()).toBeNull();
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });
});

describe('sign in from a computer', () => {
  const CODE = 'a'.repeat(43);
  const CLAIM = { number: 47, phoneSecret: 'secret', requestId: 'r1' };
  const refuse = (status: number) =>
    mockFetch.mockResolvedValueOnce({
      headers: { get: () => null },
      ok: false,
      status,
      text: async () => '{}',
    });

  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockReset();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads only the codes a Genfeed computer shows', () => {
    const read = mobileAuthService.readComputerCode;
    expect(read(`genfeed://login#${CODE}`)).toBe(CODE);
    for (const other of [
      CODE,
      `https://genfeed.ai/login#${CODE}`,
      `genfeed://login#${CODE}x`,
      `genfeed://login?code=${CODE}`,
    ])
      expect(read(other)).toBeNull();
  });

  it('sends the code in the body, never in the address', async () => {
    mockJsonResponse(CLAIM, '');
    await expect(mobileAuthService.claimComputerCode(CODE)).resolves.toEqual(
      CLAIM,
    );
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toMatch(/\/v1\/auth\/phone\/scan$/);
    expect(JSON.parse(init.body)).toEqual({
      code: CODE,
      deviceName: 'iPhone 17',
    });
  });

  it('waits through a lost connection and keeps the session once confirmed', async () => {
    mockJsonResponse({ status: 'waiting' }, '');
    mockFetch.mockRejectedValueOnce(new TypeError('offline'));
    refuse(503);
    mockJsonResponse(
      {
        session: {
          cookieName: '__Secure-better-auth.session_token',
          cookieValue: 'phone',
        },
      },
      '',
    );
    mockJsonResponse({ user: { id: 'u1' } }, '');

    const signIn = mobileAuthService.signInWithComputer(
      CLAIM,
      new AbortController().signal,
      () => true,
    );
    await vi.advanceTimersByTimeAsync(6_000);

    expect((await signIn)?.user.id).toBe('u1');
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      'genfeed.better-auth.session-cookie',
      '__Secure-better-auth.session_token=phone',
    );
  });

  it('stops when the computer cancelled', async () => {
    refuse(404);
    await expect(
      mobileAuthService.signInWithComputer(
        CLAIM,
        new AbortController().signal,
        () => true,
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  });

  it('stops asking once the person leaves the screen', async () => {
    mockJsonResponse({ status: 'waiting' }, '');
    const wait = new AbortController();
    const signIn = mobileAuthService.signInWithComputer(
      CLAIM,
      wait.signal,
      () => true,
    );
    await vi.advanceTimersByTimeAsync(0);
    wait.abort();
    await vi.advanceTimersByTimeAsync(4_000);
    await expect(signIn).resolves.toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it.each(['the person left the screen', 'another sign-in took over'])(
    'ends an issued session instead of storing it when %s',
    async (reason) => {
      const wait = new AbortController();
      let isCurrent = true;
      mockJsonResponse(
        {
          session: {
            cookieName: 'better-auth.session_token',
            cookieValue: 'phone',
          },
        },
        '',
      );
      mockFetch.mockImplementationOnce(async () => {
        if (reason === 'the person left the screen') wait.abort();
        else isCurrent = false;
        return {
          headers: { get: () => null },
          ok: true,
          text: async () => JSON.stringify({ user: { id: 'u1' } }),
        };
      });
      mockJsonResponse({}, '');

      await expect(
        mobileAuthService.signInWithComputer(
          CLAIM,
          wait.signal,
          () => isCurrent,
        ),
      ).resolves.toBeNull();
      expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
      const [url, init] = mockFetch.mock.calls[2];
      expect(url).toMatch(/\/sign-out$/);
      expect(init.headers.Cookie).toBe('better-auth.session_token=phone');
    },
  );

  describe('while the session is being written', () => {
    const stored = new Map<string, string>();
    let finishWriting: () => void;

    beforeEach(() => {
      stored.clear();
      const written = new Promise<void>((resolve) => {
        finishWriting = resolve;
      });
      // The phone session's two writes are slow, any later write is not.
      let slowWrites = 2;
      vi.mocked(SecureStore.setItemAsync).mockImplementation(
        async (key, value) => {
          if (slowWrites-- > 0) await written;
          stored.set(key, value);
        },
      );
      vi.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => {
        stored.delete(key);
      });
      mockJsonResponse(
        {
          session: {
            cookieName: 'better-auth.session_token',
            cookieValue: 'phone',
          },
        },
        '',
      );
      mockJsonResponse({ user: { id: 'u1' } }, '');
    });

    afterEach(() => {
      vi.mocked(SecureStore.setItemAsync).mockReset();
      vi.mocked(SecureStore.deleteItemAsync).mockReset();
    });

    it('removes and ends the session when the person leaves', async () => {
      const wait = new AbortController();
      const signIn = mobileAuthService.signInWithComputer(
        CLAIM,
        wait.signal,
        () => true,
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(2);
      mockJsonResponse({}, '');
      wait.abort();
      finishWriting();

      await expect(signIn).resolves.toBeNull();
      expect([...stored]).toEqual([]);
      const [url, init] = mockFetch.mock.calls[2];
      expect(url).toMatch(/\/sign-out$/);
      expect(init.headers.Cookie).toBe('better-auth.session_token=phone');
    });

    it('keeps the session of another sign-in that took over', async () => {
      let isCurrent = true;
      const signIn = mobileAuthService.signInWithComputer(
        CLAIM,
        new AbortController().signal,
        () => isCurrent,
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(2);
      isCurrent = false;
      mockJsonResponse({ user: { id: 'u2' } });
      const email = mobileAuthService.signInWithEmail({
        email: 'a@b.co',
        password: 'pw',
      });
      await vi.advanceTimersByTimeAsync(0);
      mockJsonResponse({}, '');
      finishWriting();

      await expect(signIn).resolves.toBeNull();
      await email;
      const values = [...stored.values()].join();
      expect(values).toContain('session-123');
      expect(values).toContain('u2');
      expect(values).not.toContain('phone');
      expect(values).not.toContain('u1');
    });
  });

  it('gives up on a request that never answers', async () => {
    mockFetch.mockImplementation(
      (_url: string, { signal }: RequestInit) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const signIn = expect(
      mobileAuthService.signInWithComputer(
        CLAIM,
        new AbortController().signal,
        () => true,
      ),
    ).rejects.toThrow('in time');
    await vi.advanceTimersByTimeAsync(135_000);
    await signIn;
  });
});
const { prompt } = vi.hoisted(() => ({ prompt: vi.fn() }));
vi.mock('expo-auth-session', () => ({
  AuthRequest: class {
    state = 'expected';
    redirectUri = 'genfeed://auth';
    codeVerifier = 'private-verifier';
    promptAsync = prompt;
    async getAuthRequestConfigAsync() {
      return { codeChallenge: 'challenge' };
    }
  },
}));
