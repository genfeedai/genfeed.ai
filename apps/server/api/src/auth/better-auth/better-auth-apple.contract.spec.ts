import { betterAuth } from 'better-auth';
import { type MemoryDB, memoryAdapter } from 'better-auth/adapters/memory';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BETTER_AUTH_BASE_PATH } from './better-auth.constants';
import { createBetterAuthInstance } from './better-auth.factory';
import type { ICreateBetterAuthOptions } from './better-auth.types';

const HOSTED = 'https://api.genfeed.ai';
const SECRET = 'better-auth-apple-contract-secret-with-sufficient-entropy';
const EMAIL = 'jane@example.com';
const NONCE = 'the-nonce-the-app-sent-to-apple';
const { privateKey, publicKey } = await generateKeyPair('RS256');

/** Genfeed's own providers, linking rules and hooks on in-memory tables. */
function createHarness(baseURL = HOSTED) {
  const { options } = createBetterAuthInstance({
    baseURL,
    prisma: {} as ICreateBetterAuthOptions['prisma'],
    resolveIsEmailVerificationRequired: async () => false,
    secret: SECRET,
    sendMagicLink: vi.fn(),
    sendResetPassword: vi.fn(),
    sendVerificationEmail: vi.fn(),
    trustedOrigins: [baseURL],
  });
  const database: MemoryDB = {
    account: [],
    session: [],
    user: [],
    verification: [],
  };
  const auth = betterAuth({
    account: options.account,
    basePath: BETTER_AUTH_BASE_PATH,
    baseURL,
    database: memoryAdapter(database),
    databaseHooks: options.databaseHooks,
    rateLimit: { enabled: false },
    secret: SECRET,
    socialProviders: options.socialProviders,
  });
  return {
    database,
    signIn: async (
      claims: Record<string, unknown> = {},
      idToken: Record<string, unknown> = {},
    ) => {
      const token = await new SignJWT({
        aud: 'ai.genfeed.mobile',
        email: EMAIL,
        email_verified: 'true',
        nonce: NONCE,
        sub: 'apple-user',
        ...claims,
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'apple-key' })
        .setIssuer('https://appleid.apple.com')
        .setIssuedAt()
        .setExpirationTime('10m')
        .sign(privateKey);
      return auth.handler(
        new Request(`${baseURL}${BETTER_AUTH_BASE_PATH}/sign-in/social`, {
          body: JSON.stringify({
            idToken: { nonce: NONCE, token, ...idToken },
            provider: 'apple',
          }),
          headers: { 'content-type': 'application/json' },
          method: 'POST',
        }),
      );
    },
  };
}

const existing = (emailVerified: boolean) => ({
  createdAt: new Date(),
  email: EMAIL,
  emailVerified,
  id: 'existing',
  name: 'Jane Doe',
  updatedAt: new Date(),
});

describe('Sign in with Apple', () => {
  beforeEach(async () => {
    const key = { ...(await exportJWK(publicKey)), alg: 'RS256' };
    vi.stubGlobal('fetch', async (url: RequestInfo | URL) => {
      expect(String(url)).toBe('https://appleid.apple.com/auth/keys');
      return Response.json({ keys: [{ ...key, kid: 'apple-key' }] });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates the account with the name Apple gives and starts a session', async () => {
    const { database, signIn } = createHarness();
    const response = await signIn(
      {},
      { user: { name: { firstName: 'Jane', lastName: 'Doe' } } },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toContain('session_token');
    expect(database.user).toMatchObject([
      { email: EMAIL, emailVerified: true, name: 'Jane Doe' },
    ]);
  });

  it('links a verified account and keeps its name when Apple sends none', async () => {
    const { database, signIn } = createHarness();
    database.user.push(existing(true));
    expect((await signIn()).status).toBe(200);
    expect(database.user).toHaveLength(1);
    expect(database.user[0]).toMatchObject({ name: 'Jane Doe' });
    expect(database.account).toMatchObject([
      { providerId: 'apple', userId: 'existing' },
    ]);
  });

  it.each([
    ['the Genfeed account never verified its email', false, {}],
    ['Apple did not verify the email', true, { email_verified: 'false' }],
  ])('does not link when %s', async (_name, isVerified, claims) => {
    const { database, signIn } = createHarness();
    database.user.push(existing(isVerified));
    expect((await signIn(claims)).status).toBe(401);
    expect(database.account).toHaveLength(0);
    expect(database.session).toHaveLength(0);
  });

  it.each([
    ['made for another app', { aud: 'com.example.other' }, {}],
    ['replayed with another nonce', {}, { nonce: 'other' }],
  ])('refuses a token %s', async (_name, claims, idToken) => {
    const { database, signIn } = createHarness();
    expect((await signIn(claims, idToken)).status).toBe(401);
    expect(database.user).toHaveLength(0);
  });

  it('is off on a self-hosted server', async () => {
    const { signIn } = createHarness('http://genfeed.localhost:3010');
    expect((await signIn()).status).toBe(404);
  });
});
