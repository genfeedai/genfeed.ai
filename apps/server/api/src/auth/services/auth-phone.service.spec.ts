import type { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthPhoneService } from './auth-phone.service';

const USER = { sessionId: 'computer-1', userId: 'user-1' } as User;
const COOKIE = {
  cookieName: 'better-auth.session_token',
  cookieValue: 'phone-session.signature',
};

interface Row {
  expiresAt: Date;
  id: string;
  identifier: string;
  value: string;
}

/** The verification table, with the conditional writes the flow relies on. */
function createTable() {
  const rows = new Map<string, Row>();
  return {
    rows,
    verification: {
      create: vi.fn(async ({ data }: { data: Omit<Row, 'id'> }) => {
        const row = { ...data, id: `request-${rows.size + 1}` };
        rows.set(row.id, row);
        return { ...row };
      }),
      deleteMany: vi.fn(
        async ({ where }: { where: { id?: string; value?: string } }) => {
          const row = rows.get(where.id ?? '');
          if (!row || (where.value ?? row.value) !== row.value)
            return { count: 0 };
          rows.delete(row.id);
          return { count: 1 };
        },
      ),
      findFirst: vi.fn(
        async ({
          where: {
            AND: [, key],
            expiresAt,
          },
        }: {
          where: {
            AND: [object, Partial<Row>];
            expiresAt: { gt: Date };
          };
        }) => {
          const row = [...rows.values()].find(
            ({ id, identifier }) =>
              id === key.id || identifier === key.identifier,
          );
          return row && row.expiresAt > expiresAt.gt ? { ...row } : null;
        },
      ),
      updateMany: vi.fn(
        async ({
          data,
          where,
        }: {
          data: Partial<Row>;
          where: { expiresAt: { gt: Date }; id: string; value: string };
        }) => {
          const row = rows.get(where.id);
          if (
            !row ||
            row.value !== where.value ||
            row.expiresAt <= where.expiresAt.gt
          )
            return { count: 0 };
          Object.assign(row, data);
          return { count: 1 };
        },
      ),
    },
  };
}

function setup() {
  const table = createTable();
  const session = {
    findFirst: vi.fn().mockResolvedValue({ id: 'computer-1' }),
  };
  const createSession = vi
    .fn()
    .mockResolvedValue({ cookie: COOKIE, token: 'phone-token' });
  const revokeSession = vi.fn().mockResolvedValue(undefined);
  const service = new AuthPhoneService(
    {
      createDesktopSessionCookie: createSession,
      revokeDesktopSession: revokeSession,
    } as unknown as BetterAuthService,
    createMockLogger(),
    asPrismaService({ session, verification: table.verification }),
  );
  const show = async () => {
    const { requestId, url } = await service.createCode(USER);
    return { code: url.split('#')[1], requestId, url };
  };
  const scan = (code: string, deviceName = 'iPhone 17') =>
    service.scan({ code, deviceName });
  const collect = ({
    phoneSecret,
    requestId,
  }: {
    phoneSecret: string;
    requestId: string;
  }) => service.collectSession({ phoneSecret, requestId }, '203.0.113.7');
  /** A phone that scanned and whose number was picked. */
  const approve = async () => {
    const { code, requestId } = await show();
    const claim = await scan(code);
    await service.confirm(USER, { number: claim.number, requestId });
    return claim;
  };
  return {
    approve,
    collect,
    createSession,
    revokeSession,
    scan,
    service,
    session,
    show,
    table,
  };
}

describe('AuthPhoneService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('signs the phone in only after its number is picked on the computer', async () => {
    const { collect, createSession, scan, service, show } = setup();
    const { code, requestId } = await show();
    expect(await service.getStatus(USER, { requestId })).toMatchObject({
      status: 'waiting',
    });

    const claim = await scan(code);
    expect(await collect(claim)).toEqual({ status: 'waiting' });
    expect(createSession).not.toHaveBeenCalled();
    const status = await service.getStatus(USER, { requestId });
    expect(status).toMatchObject({
      deviceName: 'iPhone 17',
      status: 'scanned',
    });
    expect(new Set(status.choices).size).toBe(3);
    expect(status.choices).toContain(claim.number);

    await service.confirm(USER, { number: claim.number, requestId });
    expect(await collect(claim)).toEqual({ session: COOKIE });
    expect(createSession).toHaveBeenCalledWith('user-1', {
      ipAddress: '203.0.113.7',
      userAgent: 'Genfeed app on iPhone 17',
    });
    expect(await service.getStatus(USER, { requestId })).toMatchObject({
      status: 'signedIn',
    });
  });

  it('stores neither the code nor the phone secret, and never tells the computer the number', async () => {
    const { scan, service, show, table } = setup();
    const { code, requestId } = await show();
    const { number, phoneSecret } = await scan(code);

    const stored = JSON.stringify([...table.rows.values()]);
    expect(stored).not.toContain(code);
    expect(stored).not.toContain(phoneSecret);
    const status = await service.getStatus(USER, { requestId });
    expect(status).not.toHaveProperty('number', number);
  });

  it('refuses an expired code', async () => {
    const { scan, show } = setup();
    const { code } = await show();
    vi.advanceTimersByTime(120_000);
    await expect(scan(code)).rejects.toThrow(NotFoundException);
  });

  it('refuses a phone that is confirmed too late', async () => {
    const { collect, createSession, scan, service, show } = setup();
    const { code, requestId } = await show();
    const claim = await scan(code);
    vi.advanceTimersByTime(120_000);
    await expect(
      service.confirm(USER, { number: claim.number, requestId }),
    ).rejects.toThrow(NotFoundException);
    await expect(collect(claim)).rejects.toThrow(NotFoundException);
    expect(createSession).not.toHaveBeenCalled();
  });

  it('works for one scan and one session only', async () => {
    const { collect, createSession, scan, service, show } = setup();
    const { code, requestId } = await show();
    const claim = await scan(code);
    await expect(scan(code)).rejects.toThrow(NotFoundException);

    await service.confirm(USER, { number: claim.number, requestId });
    await collect(claim);
    await expect(collect(claim)).rejects.toThrow(NotFoundException);
    expect(createSession).toHaveBeenCalledTimes(1);
  });

  it('lets one of two simultaneous phones in', async () => {
    const { scan, show } = setup();
    const { code } = await show();
    const results = await Promise.allSettled([scan(code), scan(code)]);
    expect(results.map(({ status }) => status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
  });

  it('ends the request when the wrong number is picked', async () => {
    const { collect, scan, service, show } = setup();
    const { code, requestId } = await show();
    const claim = await scan(code);
    const { choices = [] } = await service.getStatus(USER, { requestId });
    const wrong = choices.find((choice) => choice !== claim.number) ?? 0;

    await expect(
      service.confirm(USER, { number: wrong, requestId }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.confirm(USER, { number: claim.number, requestId }),
    ).rejects.toThrow(NotFoundException);
    await expect(collect(claim)).rejects.toThrow(NotFoundException);
  });

  it.each(['waiting', 'scanned', 'approved'] as const)(
    'signs nobody in after a cancel while %s',
    async (stage) => {
      const { collect, createSession, scan, service, show } = setup();
      const { code, requestId } = await show();
      const claim = stage === 'waiting' ? null : await scan(code);
      if (claim && stage === 'approved')
        await service.confirm(USER, { number: claim.number, requestId });

      await service.cancel(USER, { requestId });

      await expect(claim ? collect(claim) : scan(code)).rejects.toThrow(
        NotFoundException,
      );
      expect(createSession).not.toHaveBeenCalled();
    },
  );

  it('revokes the session when the computer cancels while it is created', async () => {
    const { approve, collect, createSession, revokeSession, service } = setup();
    const claim = await approve();
    const { requestId } = claim;
    createSession.mockImplementationOnce(async () => {
      expect(await service.getStatus(USER, { requestId })).toMatchObject({
        status: 'approved',
      });
      await service.cancel(USER, { requestId });
      return { cookie: COOKIE, token: 'phone-token' };
    });
    await expect(collect(claim)).rejects.toThrow(NotFoundException);
    expect(revokeSession).toHaveBeenCalledWith('phone-token');
  });

  it('does not claim to cancel a phone that is already signed in', async () => {
    const { approve, collect, revokeSession, service } = setup();
    const claim = await approve();
    const { requestId } = claim;
    await collect(claim);
    await expect(service.cancel(USER, { requestId })).rejects.toThrow(
      ConflictException,
    );
    expect(await service.getStatus(USER, { requestId })).toMatchObject({
      status: 'signedIn',
    });
    expect(revokeSession).not.toHaveBeenCalled();
  });

  it('cancels even when a phone scans at that moment', async () => {
    const { collect, scan, service, show, table } = setup();
    const { code, requestId } = await show();
    let claim: Awaited<ReturnType<typeof scan>> | undefined;
    const remove = table.verification.deleteMany.getMockImplementation();
    table.verification.deleteMany.mockImplementationOnce(async (args) => {
      claim = await scan(code);
      return remove?.(args) ?? { count: 0 };
    });
    await service.cancel(USER, { requestId });
    expect(claim).toBeDefined();
    if (claim) await expect(collect(claim)).rejects.toThrow(NotFoundException);
  });

  it('gives the session to no phone but the one that scanned', async () => {
    const { collect, createSession, scan, service, show } = setup();
    const { code, requestId } = await show();
    const claim = await scan(code);
    await service.confirm(USER, { number: claim.number, requestId });
    await expect(
      collect({ phoneSecret: 'x'.repeat(43), requestId }),
    ).rejects.toThrow(NotFoundException);
    expect(createSession).not.toHaveBeenCalled();
    expect(await collect(claim)).toEqual({ session: COOKIE });
  });

  it.each([
    ['another person', { ...USER, userId: 'user-2' }],
    ['another session of the same person', { ...USER, sessionId: 'other' }],
  ])('does not answer %s', async (_who, other) => {
    const { scan, service, show } = setup();
    const { code, requestId } = await show();
    const { number } = await scan(code);
    await expect(service.getStatus(other, { requestId })).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.confirm(other, { number, requestId })).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.cancel(other, { requestId })).rejects.toThrow(
      NotFoundException,
    );
  });

  it.each([
    ['an API key', { ...USER, isApiKey: true }],
    ['a caller without a session', { userId: 'user-1' } as User],
  ])('refuses a code for %s', async (_who, caller) => {
    const { service, table } = setup();
    await expect(service.createCode(caller)).rejects.toThrow(
      ForbiddenException,
    );
    expect(table.rows.size).toBe(0);
  });

  it('follows the computer: signed out means no code, no scan, no session', async () => {
    const { collect, createSession, scan, service, session, show, table } =
      setup();
    const first = await show();
    const second = await show();
    const claim = await scan(second.code);
    await service.confirm(USER, {
      number: claim.number,
      requestId: second.requestId,
    });

    session.findFirst.mockResolvedValue(null);

    await expect(service.createCode(USER)).rejects.toThrow(ForbiddenException);
    await expect(scan(first.code)).rejects.toThrow(NotFoundException);
    await expect(collect(claim)).rejects.toThrow(NotFoundException);
    expect(createSession).not.toHaveBeenCalled();
    expect(table.rows.has(second.requestId)).toBe(false);
  });

  it('does not report a phone that got no session', async () => {
    const { collect, createSession, scan, service, show } = setup();
    const { code, requestId } = await show();
    const claim = await scan(code);
    await service.confirm(USER, { number: claim.number, requestId });
    createSession.mockRejectedValueOnce(new Error('database is down'));
    await expect(collect(claim)).rejects.toThrow('database is down');
    await expect(service.getStatus(USER, { requestId })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('shows a readable device name', async () => {
    const { scan, service, show } = setup();
    const { code, requestId } = await show();
    await scan(code, `\u202e\n${'n'.repeat(90)}`);
    expect((await service.getStatus(USER, { requestId })).deviceName).toBe(
      'n'.repeat(60),
    );
  });
});
