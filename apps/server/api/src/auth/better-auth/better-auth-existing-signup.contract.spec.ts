import { betterAuth } from 'better-auth';
import { type MemoryDB, memoryAdapter } from 'better-auth/adapters/memory';
import { describe, expect, it, vi } from 'vitest';
import { BETTER_AUTH_BASE_PATH } from './better-auth.constants';
import {
  buildAuthBeforeHook,
  buildBetterAuthUserDatabaseHooks,
} from './better-auth.factory';
import type { ICreateBetterAuthOptions } from './better-auth.types';
import { buildBetterAuthEmailPasswordOptions } from './better-auth-email-password.util';
import { betterAuthUserAdditionalFields } from './better-auth-user-fields';

const AUTH_BASE_URL = 'http://localhost:3010';
const AUTH_SECRET =
  'better-auth-existing-signup-contract-secret-with-sufficient-entropy';
const EXISTING_EMAIL = 'already-registered@example.com';
const NEW_EMAIL = 'brand-new@example.com';
const PASSWORD = 'correct-horse-battery-staple';

/**
 * Drives the production email/password options against a real Better Auth
 * instance with verification required (the hosted setting), so the contract is
 * what the route answers, not how the callbacks are called.
 */
function createHarness({
  onExistingUserSignUp = vi.fn(async () => undefined),
}: {
  onExistingUserSignUp?: (params: { email: string }) => Promise<void>;
} = {}) {
  const database: MemoryDB = {
    account: [],
    session: [],
    user: [],
    verification: [],
  };
  const sendVerificationEmail = vi.fn(async () => undefined);

  const auth = betterAuth({
    basePath: BETTER_AUTH_BASE_PATH,
    baseURL: AUTH_BASE_URL,
    database: memoryAdapter(database),
    databaseHooks: buildBetterAuthUserDatabaseHooks(),
    emailAndPassword: buildBetterAuthEmailPasswordOptions({
      onExistingUserSignUp,
      sendResetPassword: vi.fn(async () => undefined),
    }),
    emailVerification: {
      sendOnSignIn: false,
      sendOnSignUp: false,
      sendVerificationEmail,
    },
    hooks: {
      before: buildAuthBeforeHook({
        prisma: {} as ICreateBetterAuthOptions['prisma'],
        resolveIsEmailVerificationRequired: async () => true,
      }),
    },
    rateLimit: { enabled: false },
    secret: AUTH_SECRET,
    user: { additionalFields: betterAuthUserAdditionalFields },
  });

  async function signUp(email: string) {
    const response = await auth.handler(
      new Request(`${AUTH_BASE_URL}${BETTER_AUTH_BASE_PATH}/sign-up/email`, {
        body: JSON.stringify({
          email,
          image: 'https://example.com/avatar.png',
          name: 'Contract User',
          password: PASSWORD,
        }),
        headers: { 'content-type': 'application/json', origin: AUTH_BASE_URL },
        method: 'POST',
      }),
    );
    return {
      body: (await response.json()) as {
        token: string | null;
        user: Record<string, unknown>;
      },
      status: response.status,
    };
  }

  return { onExistingUserSignUp, sendVerificationEmail, signUp };
}

describe('Sign-up for an email that already has an account', () => {
  it('answers a registered email exactly like a new one', async () => {
    const harness = createHarness();

    const created = await harness.signUp(EXISTING_EMAIL);
    const existing = await harness.signUp(EXISTING_EMAIL);
    const fresh = await harness.signUp(NEW_EMAIL);

    expect(existing.status).toBe(created.status);
    expect(existing.status).toBe(fresh.status);
    expect(existing.body.token).toBeNull();
    expect(fresh.body.token).toBeNull();
    expect(Object.keys(existing.body).sort()).toEqual(
      Object.keys(fresh.body).sort(),
    );
    expect(Object.keys(existing.body.user).sort()).toEqual(
      Object.keys(fresh.body.user).sort(),
    );
    // A created user carries a generated handle; the stand-in must too, or a
    // null handle gives the registered address away.
    expect(typeof fresh.body.user.handle).toBe('string');
    expect(typeof existing.body.user.handle).toBe('string');
    for (const key of Object.keys(fresh.body.user)) {
      expect(typeof existing.body.user[key]).toBe(typeof fresh.body.user[key]);
    }
  });

  it('tells only the existing account owner, and only for a registered email', async () => {
    const harness = createHarness();

    await harness.signUp(EXISTING_EMAIL);
    expect(harness.onExistingUserSignUp).not.toHaveBeenCalled();

    await harness.signUp(EXISTING_EMAIL);
    await harness.signUp(NEW_EMAIL);
    expect(harness.onExistingUserSignUp).toHaveBeenCalledTimes(1);
    expect(harness.onExistingUserSignUp).toHaveBeenCalledWith({
      email: EXISTING_EMAIL,
    });
  });

  it('does not change the answer when the notice cannot be delivered', async () => {
    const harness = createHarness({
      onExistingUserSignUp: vi.fn(async () => {
        throw new Error('mailer down');
      }),
    });

    const created = await harness.signUp(EXISTING_EMAIL);
    const existing = await harness.signUp(EXISTING_EMAIL);

    expect(existing.status).toBe(created.status);
    expect(existing.body.token).toBeNull();
  });
});
