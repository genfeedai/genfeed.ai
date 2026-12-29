import { randomUUID } from 'node:crypto';
import type { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { type Prisma, PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthPhoneService } from './auth-phone.service';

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
    throw new Error('Phone sign-in proof needs a disposable local database');
  }
}

describe.skipIf(!connectionString)('phone sign-in against PostgreSQL', () => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  });
  const createSession = vi.fn(async () => ({ cookie: {}, token: 'token' }));
  const revokeSession = vi.fn(async () => undefined);
  const service = new AuthPhoneService(
    {
      createDesktopSessionCookie: createSession,
      revokeDesktopSession: revokeSession,
    } as unknown as BetterAuthService,
    createMockLogger(),
    asPrismaService(prisma),
  );
  const userId = `phone-user-${randomUUID()}`;
  const user = { sessionId: userId, userId } as User;

  /** A signed-in browser, unless `session` or `account` says otherwise. */
  async function signIn(
    session: Partial<Prisma.SessionUncheckedCreateInput> = {},
    account: Partial<Prisma.UserUncheckedCreateInput> = {},
  ) {
    await prisma.user.create({
      data: { handle: userId, id: userId, ...account },
    });
    await prisma.session.create({
      data: {
        expiresAt: new Date(Date.now() + 60_000),
        id: userId,
        token: userId,
        userAgent: 'Mozilla/5.0',
        userId,
        ...session,
      },
    });
  }

  beforeEach(async () => {
    createSession.mockClear();
    revokeSession.mockClear();
    await prisma.user.deleteMany({ where: { id: userId } });
  });
  afterAll(async () => {
    await prisma.verification.deleteMany({
      where: { value: { contains: userId } },
    });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('gives one of many simultaneous phones the code, and one session', async () => {
    await signIn();
    const { requestId, url } = await service.createCode(user);
    const code = url.split('#')[1];

    const scans = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        service.scan({ code, deviceName: 'iPhone' }),
      ),
    );
    const claims = scans.flatMap((scan) =>
      scan.status === 'fulfilled' ? [scan.value] : [],
    );
    expect(claims).toHaveLength(1);
    const [{ number, phoneSecret }] = claims;

    await service.confirm(user, { number, requestId });
    const sessions = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        service.collectSession({ phoneSecret, requestId }, undefined),
      ),
    );
    expect(sessions.filter((s) => s.status === 'fulfilled')).toHaveLength(1);
    expect(createSession).toHaveBeenCalledTimes(1);
  });

  it('never both cancels and signs in', async () => {
    await signIn();
    for (let round = 0; round < 10; round += 1) {
      createSession.mockClear();
      revokeSession.mockClear();
      const { requestId, url } = await service.createCode(user);
      const { number, phoneSecret } = await service.scan({
        code: url.split('#')[1],
        deviceName: 'iPhone',
      });
      await service.confirm(user, { number, requestId });
      const [cancelled, collected] = await Promise.allSettled([
        service.cancel(user, { requestId }),
        service.collectSession({ phoneSecret, requestId }, undefined),
      ]);
      expect([cancelled.status, collected.status].sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      if (cancelled.status === 'fulfilled')
        expect(revokeSession.mock.calls.length).toBe(
          createSession.mock.calls.length,
        );
    }
  });

  it.each<
    [
      string,
      Partial<Prisma.SessionUncheckedCreateInput>?,
      Partial<Prisma.UserUncheckedCreateInput>?,
    ]
  >([
    ['a browser'],
    ['the desktop app', { desktopApiKeyId: 'key', userAgent: '' }],
    [
      'an account whose ban ended',
      {},
      { banExpires: new Date(0), banned: true },
    ],
  ])('lets %s show a code', async (_who, session, account) => {
    await signIn(session, account);
    await expect(service.createCode(user)).resolves.toHaveProperty('url');
  });

  it.each<
    [
      string,
      Partial<Prisma.SessionUncheckedCreateInput>?,
      Partial<Prisma.UserUncheckedCreateInput>?,
    ]
  >([
    ['an expired session', { expiresAt: new Date(0) }],
    ['an operator viewing as the person', { impersonatedBy: 'operator' }],
    ['the admin CLI', { userAgent: '' }],
    ['a session of no known kind', { userAgent: null }],
    ['a blocked account', {}, { banned: true }],
    ['a deleted account', {}, { isDeleted: true }],
  ])('refuses a code for %s', async (_who, session, account) => {
    await signIn(session, account);
    await expect(service.createCode(user)).rejects.toThrow('Sign in');
  });

  it('refuses a computer that signed out', async () => {
    await expect(service.createCode(user)).rejects.toThrow('Sign in');
  });
});
