// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { mobileAuthService } from '@/services/auth.service';
import { createMobileSessionFixture } from '../../../server/api/test/fixtures/mobile-session.fixture';

const origin = vi.hoisted(() => 'https://api.example.test:8443');
vi.mock('expo-auth-session', () => ({ AuthRequest: vi.fn() }));
vi.mock('@/services/api/base-http.service', () => ({
  API_URL: `${origin}/v1`,
}));

const storage = vi.hoisted(() => new Map<string, string>());
vi.mock('expo-secure-store', () => ({
  deleteItemAsync: async (key: string) => storage.delete(key),
  getItemAsync: async (key: string) => storage.get(key) ?? null,
}));

afterEach(() => {
  storage.clear();
  vi.unstubAllGlobals();
});

it('prevents the same cookie from minting a JWT after mobile sign-out', async () => {
  const { cookie, fetch } = await createMobileSessionFixture(origin);
  vi.stubGlobal('fetch', fetch);

  await expect(mobileAuthService.getJwt(cookie)).resolves.toEqual(
    expect.any(String),
  );
  await mobileAuthService.signOut(cookie);

  const replay = await fetch(`${origin}/v1/auth/token`, {
    headers: { cookie },
  });
  expect(replay.status).toBe(401);
});

it('clears the stored session and user even when offline', async () => {
  storage.set('genfeed.better-auth.session-cookie', 'session=value');
  storage.set(
    'genfeed.better-auth.user',
    JSON.stringify({ id: 'mobile-user' }),
  );
  vi.stubGlobal('fetch', async () => {
    throw new Error('offline');
  });

  const stored = await mobileAuthService.getStoredSession();
  expect(stored).toEqual({
    cookieHeader: 'session=value',
    user: { id: 'mobile-user' },
  });
  await mobileAuthService.signOut(stored.cookieHeader);

  expect(await mobileAuthService.getStoredSession()).toEqual({
    cookieHeader: null,
    user: null,
  });
});
