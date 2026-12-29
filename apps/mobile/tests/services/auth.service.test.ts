import * as Apple from 'expo-apple-authentication';
import * as SecureStore from 'expo-secure-store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
