import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { jwt } from 'better-auth/plugins';
import { BETTER_AUTH_BASE_PATH } from '../../src/auth/better-auth/better-auth.constants';
import { desktopSession } from '../../src/auth/better-auth/plugins/desktop-session.plugin';

export async function createMobileSessionFixture(baseURL: string) {
  const userId = 'mobile-user';
  const auth = betterAuth({
    // Better Auth skips origin checks under Vitest unless explicitly enabled.
    advanced: { disableOriginCheck: false },
    basePath: BETTER_AUTH_BASE_PATH,
    baseURL,
    database: memoryAdapter({
      account: [],
      jwks: [],
      session: [],
      user: [{ id: userId, email: 'mobile@example.com', name: 'Mobile' }],
      verification: [],
    }),
    plugins: [desktopSession(), jwt()],
    rateLimit: { enabled: false },
    secret: 'mobile-session-contract-secret-with-sufficient-entropy',
  });
  const { headers } = await auth.api.createDesktopSession({
    body: { userId },
    returnHeaders: true,
  });
  const cookie = headers.get('set-cookie')?.split(';')[0];
  if (!cookie) throw new Error('Missing session cookie');

  return {
    cookie,
    fetch: (url: string, init: RequestInit) =>
      auth.handler(new Request(url, init)),
  };
}
