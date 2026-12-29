import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildBetterAuthMagicLinkOptions } from './better-auth.factory';
import {
  buildBetterAuthSignupGate,
  SIGNUP_INVITE_ONLY_CODE,
} from './better-auth-signup-gate.util';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: CI provisions this fully migrated, disposable database for the
// *.postgres.spec.ts suites. Never DATABASE_URL, never a shared server.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/test/i.test(url.pathname)
  ) {
    throw new Error('Sign-in lookup proof needs a disposable local database');
  }
}

describe.skipIf(!connectionString)(
  'sign-in address lookups against PostgreSQL',
  () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });
    const suffix = randomUUID().slice(0, 8);
    const domain = `${suffix}.example`;
    const userId = `lookup-user-${suffix}`;
    const gate = buildBetterAuthSignupGate({
      prisma,
      resolveIsInviteOnly: async () => true,
    });

    async function requestSignUpLink(email: string): Promise<boolean> {
      let sent = false;
      const options = buildBetterAuthMagicLinkOptions({
        prisma,
        sendMagicLink: async () => {
          sent = true;
        },
      });
      await options.sendMagicLink({
        email,
        metadata: { intent: 'signup' },
        token: 'token',
        url: 'https://app.genfeed.test/verify',
      });
      return sent;
    }

    beforeAll(async () => {
      await prisma.user.create({
        data: { email: `aXb@${domain}`, handle: userId, id: userId },
      });
    });

    afterAll(async () => {
      await prisma.user.deleteMany({ where: { id: userId } });
      await prisma.$disconnect();
    });

    it.each(['a_b', '%'])(
      'does not take %s for the address of an existing user',
      async (local) => {
        await expect(
          gate.assertCanRequestMagicLink(`${local}@${domain}`),
        ).rejects.toMatchObject({ body: { code: SIGNUP_INVITE_ONLY_CODE } });
        await expect(requestSignUpLink(`${local}@${domain}`)).resolves.toBe(
          true,
        );
      },
    );

    it('finds the account stored in mixed case', async () => {
      await expect(
        gate.assertCanRequestMagicLink(`axb@${domain}`),
      ).resolves.toBeUndefined();
      await expect(requestSignUpLink(`axb@${domain}`)).rejects.toMatchObject({
        body: { code: 'USER_ALREADY_EXISTS' },
      });
    });
  },
);
