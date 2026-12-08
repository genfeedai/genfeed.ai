import { randomUUID } from 'node:crypto';
import type { ICreateBetterAuthOptions } from './better-auth.types';

const NON_ALPHANUMERIC_RUNS_PATTERN = /[^a-z0-9]+/g;
const EDGE_HYPHENS_PATTERN = /^-+|-+$/g;

/**
 * Derive a unique, URL-safe `User.handle` for first-party sign-ups. The existing
 * `handle` column is required + unique and Better Auth does not populate it, so a
 * `user.create.before` hook fills it. The random suffix avoids collisions on the
 * unique index without a read-then-write race.
 */
export function generateHandle(input: {
  email?: string | null;
  name?: string | null;
}): string {
  const base =
    (input.email?.split('@')[0] ?? input.name ?? 'user')
      .toLowerCase()
      .replace(NON_ALPHANUMERIC_RUNS_PATTERN, '-')
      .replace(EDGE_HYPHENS_PATTERN, '')
      .slice(0, 24) || 'user';
  return `${base}-${randomUUID().slice(0, 8)}`;
}

/**
 * Email/password options, kept in one reusable boundary so a contract test runs
 * the exact production behaviour. When email verification is required, a
 * sign-up for an address that already has an account gets the same answer as a
 * new address (Better Auth's generic duplicate response: no token, a synthetic
 * user), so the route does not confirm which addresses are registered. The
 * account's owner is told by email instead, and a delivery failure never
 * changes the response.
 */
export function buildBetterAuthEmailPasswordOptions({
  onExistingUserSignUp,
  sendResetPassword,
}: Pick<
  ICreateBetterAuthOptions,
  'onExistingUserSignUp' | 'sendResetPassword'
>) {
  return {
    // The stand-in user for a registered email must look like a created one.
    // A real sign-up gets a generated handle from the create hook, so a null
    // handle would tell the caller the address is taken.
    customSyntheticUser: ({
      additionalFields,
      coreFields,
      id,
    }: {
      additionalFields: Record<string, unknown>;
      coreFields: Record<string, unknown>;
      id: string;
    }) => ({
      ...coreFields,
      ...additionalFields,
      handle: generateHandle({
        email: coreFields.email as string | undefined,
        name: coreFields.name as string | undefined,
      }),
      id,
    }),
    enabled: true,
    onExistingUserSignUp: async ({ user }: { user: { email: string } }) => {
      try {
        await onExistingUserSignUp?.({ email: user.email });
      } catch {
        // The response must not depend on whether the notice was delivered.
      }
    },
    requireEmailVerification: false,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({
      token,
      url,
      user,
    }: {
      token: string;
      url: string;
      user: { email: string };
    }) => {
      await sendResetPassword({
        token,
        url,
        user: { email: user.email },
      });
    },
  };
}
