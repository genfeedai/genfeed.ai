import { createHash } from 'node:crypto';
import type { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { DESKTOP_SESSION_API_KEY_KIND } from '@genfeedai/contracts/constants';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetIsSuperAdmin } = vi.hoisted(() => ({
  mockGetIsSuperAdmin: vi.fn(),
}));

vi.mock('@api/helpers/utils/auth/auth.util', () => ({
  getIsSuperAdmin: mockGetIsSuperAdmin,
}));

vi.mock('@api/auth/better-auth/better-auth.service', () => ({
  BetterAuthService: class BetterAuthService {},
}));

vi.mock('@api/collections/api-keys/services/api-keys.service', () => ({
  ApiKeysService: class ApiKeysService {},
}));

vi.mock('@api/shared/modules/prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

vi.mock('@libs/logger/logger.service', () => ({
  LoggerService: class LoggerService {},
}));

vi.mock('@genfeedai/contracts', async (original) => ({
  ...(await original<typeof import('@genfeedai/contracts')>()),
  ActionOrigin: {
    UI: 'ui',
  },
  API_KEY_ACTION_ORIGIN_METADATA_KEY: 'actionOrigin',
  ApiKeyCategory: {
    GENFEEDAI: 'GENFEEDAI',
  },
  ApiKeyScope: {
    ADMIN: 'ADMIN',
    ANALYTICS_READ: 'ANALYTICS_READ',
    ARTICLES_CREATE: 'ARTICLES_CREATE',
    ARTICLES_READ: 'ARTICLES_READ',
    BRANDS_READ: 'BRANDS_READ',
    CREDITS_PROVISION: 'CREDITS_PROVISION',
    CREDITS_READ: 'CREDITS_READ',
    IMAGES_CREATE: 'IMAGES_CREATE',
    IMAGES_DELETE: 'IMAGES_DELETE',
    IMAGES_READ: 'IMAGES_READ',
    IMAGES_UPDATE: 'IMAGES_UPDATE',
    POSTS_DRAFT: 'POSTS_DRAFT',
    PROMPTS_CREATE: 'PROMPTS_CREATE',
    PROMPTS_READ: 'PROMPTS_READ',
    VIDEOS_CREATE: 'VIDEOS_CREATE',
    VIDEOS_READ: 'VIDEOS_READ',
    VIDEOS_UPDATE: 'VIDEOS_UPDATE',
  },
}));

const { AuthDesktopService } = await import('./auth-desktop.service');

const userId = testId('user');
const organizationId = testId('org');
const codeVerifier = 'desktop-code-verifier-desktop-code-verifier-desktop-code';
const state = 'desktop-state-desktop-state';

const desktopCookie = {
  cookieName: 'better-auth.session_token',
  cookieValue: 'better-auth-session-token.signature',
  expiresAt: '2026-11-03T12:00:00.000Z',
  httpOnly: true,
  path: '/',
  sameSite: 'lax' as const,
  secure: false,
};

interface BuildServiceOptions {
  apiKeyError?: Error;
  isBetterAuthDisabled?: boolean;
}

const toBase64Url = (input: Buffer): string =>
  input
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const buildCodeChallenge = (verifier: string): string =>
  toBase64Url(createHash('sha256').update(verifier).digest());

const makeUser = (): User =>
  ({
    emailAddresses: [{ emailAddress: 'desktop@example.com' }],
    firstName: 'Desktop',
    lastName: 'User',
    isSuperAdmin: false,
    organizationId: organizationId,
    userId: userId,
  }) as unknown as User;

const makeRequest = () => ({ context: {} }) as never;

function buildService(options: BuildServiceOptions = {}) {
  const records = new Map<string, Record<string, unknown>>();
  const issuedSessionTokens = new Set<string>();
  const apiKeysService = {
    createWithKey: options.apiKeyError
      ? vi.fn().mockRejectedValue(options.apiKeyError)
      : vi.fn().mockResolvedValue({
          apiKey: { id: 'desktop-key-1' },
          plainKey: 'gf_desktop_key',
        }),
    invalidateRotationCaches: vi.fn().mockResolvedValue(undefined),
  } as unknown as ApiKeysService;
  let sessionSequence = 0;
  const betterAuthService = {
    createDesktopSessionCookie: vi.fn(async () => {
      if (options.isBetterAuthDisabled) {
        return null;
      }
      sessionSequence += 1;
      const token = `better-auth-session-token-${sessionSequence}`;
      issuedSessionTokens.add(token);
      return {
        cookie: desktopCookie,
        sessionId: `session-${sessionSequence}`,
        token,
      };
    }),
    revokeDesktopSession: vi.fn(async (token: string) => {
      issuedSessionTokens.delete(token);
    }),
  } as unknown as BetterAuthService;
  const logger = createMockLogger();
  // A transaction that keeps what its callback wrote, or puts every code back
  // as it was when the callback throws.
  const runTransaction = async <R>(
    run: (transaction: PrismaService) => Promise<R>,
  ): Promise<R> => {
    const saved = new Map(
      Array.from(records, ([key, row]) => [key, { ...row }]),
    );
    try {
      return await run(prisma);
    } catch (error) {
      for (const [key, row] of records) {
        Object.assign(row, saved.get(key));
      }
      throw error;
    }
  };
  const prisma = asPrismaService({
    $transaction: vi.fn(runTransaction),
    session: { update: vi.fn().mockResolvedValue({}) },
    desktopAuthCode: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const record = {
          ...data,
          id: `desktop-auth-code-${records.size + 1}`,
          usedAt: null,
        };
        records.set(String(data.codeHash), record);
        return record;
      }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: vi.fn(
        async ({ where }: { where: { stateHash: string; userId: string } }) =>
          Array.from(records.values())
            .reverse()
            .filter(
              (candidate) =>
                candidate.stateHash === where.stateHash &&
                candidate.userId === where.userId,
            ),
      ),
      findUnique: vi.fn(
        async ({ where }: { where: { codeHash: string } }) =>
          records.get(where.codeHash) ?? null,
      ),
      updateMany: vi.fn(
        async ({
          data,
          where,
        }: {
          data: Record<string, unknown>;
          where: { id: string; usedAt: null };
        }) => {
          const record = Array.from(records.values()).find(
            (candidate) =>
              candidate.id === where.id && candidate.usedAt === where.usedAt,
          );

          if (!record) {
            return { count: 0 };
          }

          Object.assign(record, data);
          return { count: 1 };
        },
      ),
    },
  });

  return {
    apiKeysService,
    betterAuthService,
    issuedSessionTokens,
    logger,
    prisma,
    service: new AuthDesktopService(
      apiKeysService,
      betterAuthService,
      logger,
      prisma,
    ),
  };
}

async function createAuthorization(
  service: InstanceType<typeof AuthDesktopService>,
) {
  return service.createCode(makeUser(), makeRequest(), {
    codeChallenge: buildCodeChallenge(codeVerifier),
    codeChallengeMethod: 'S256',
    state,
  });
}

const DEVICE = {
  ipAddress: '203.0.113.7',
  userAgent: 'Genfeed app on iPhone',
};

describe('AuthDesktopService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetIsSuperAdmin.mockReturnValue(false);
  });

  it('refuses sign-out without an authenticated API key', async () => {
    const { service } = buildService();
    await expect(service.signOut(makeUser())).rejects.toThrow('Desktop');
  });

  it('stores the browser auth code without creating credentials early', async () => {
    const { apiKeysService, betterAuthService, service } = buildService();

    const result = await createAuthorization(service);

    expect(result.code).toBeTypeOf('string');
    expect(apiKeysService.createWithKey).not.toHaveBeenCalled();
    expect(betterAuthService.createDesktopSessionCookie).not.toHaveBeenCalled();
  });

  it('returns the API token and signed Better Auth session after a valid exchange', async () => {
    const { apiKeysService, betterAuthService, prisma, service } =
      buildService();
    const authorization = await createAuthorization(service);

    const result = await service.exchangeCode(
      { code: authorization.code, codeVerifier, state },
      DEVICE,
    );

    expect(prisma.session.update).toHaveBeenCalledWith({
      where: { id: 'session-1', userId },
      data: { desktopApiKeyId: 'desktop-key-1' },
    });
    expect(result.token).toBe('gf_desktop_key');
    expect(result.session).toEqual(desktopCookie);
    expect(betterAuthService.createDesktopSessionCookie).toHaveBeenCalledWith(
      userId,
      DEVICE,
    );
    expect(apiKeysService.createWithKey).toHaveBeenCalledWith(
      expect.objectContaining({
        expiresAt: expect.any(String),
        // Brand access recognises the Desktop sign-in by this kind.
        metadata: {
          kind: DESKTOP_SESSION_API_KEY_KIND,
        },
        organizationId,
        scopes: expect.arrayContaining(['IMAGES_DELETE']),
        userId,
      }),
      'ui',
      expect.anything(),
    );
  });

  it('reports the code as pending until the desktop app exchanges it', async () => {
    const { service } = buildService();
    const authorization = await createAuthorization(service);

    await expect(service.getCodeStatus(makeUser(), { state })).resolves.toEqual(
      { status: 'pending' },
    );

    await service.exchangeCode({
      code: authorization.code,
      codeVerifier,
      state,
    });

    await expect(service.getCodeStatus(makeUser(), { state })).resolves.toEqual(
      { status: 'exchanged' },
    );
  });

  it('reports exchanged when an earlier code for the same state was used after a retry', async () => {
    const { service } = buildService();
    const firstAuthorization = await createAuthorization(service);
    await createAuthorization(service);

    await expect(service.getCodeStatus(makeUser(), { state })).resolves.toEqual(
      { status: 'pending' },
    );

    await service.exchangeCode({
      code: firstAuthorization.code,
      codeVerifier,
      state,
    });

    await expect(service.getCodeStatus(makeUser(), { state })).resolves.toEqual(
      { status: 'exchanged' },
    );
  });

  it('reports expired for an unknown state or another user', async () => {
    const { service } = buildService();
    await createAuthorization(service);
    const otherUser = {
      ...makeUser(),
      userId: testId('other-user'),
    } as unknown as User;

    await expect(
      service.getCodeStatus(makeUser(), { state: 'unknown-state-value-1' }),
    ).resolves.toEqual({ status: 'expired' });
    await expect(service.getCodeStatus(otherUser, { state })).resolves.toEqual({
      status: 'expired',
    });
  });

  it('keeps recently exchanged codes readable during cleanup', async () => {
    const { prisma, service } = buildService();

    await createAuthorization(service);

    expect(prisma.desktopAuthCode.deleteMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { expiresAt: { lte: expect.any(Date) } },
          { usedAt: { lte: expect.any(Date) } },
        ],
      },
    });
    const [call] = vi.mocked(prisma.desktopAuthCode.deleteMany).mock
      .calls[0] as [{ where: { OR: [unknown, { usedAt: { lte: Date } }] } }];
    const usedCutoff = call.where.OR[1].usedAt.lte;
    expect(Date.now() - usedCutoff.getTime()).toBeGreaterThanOrEqual(
      5 * 60 * 1000 - 1000,
    );
  });

  it('rejects a replay without minting a second API key or session', async () => {
    const { apiKeysService, betterAuthService, service } = buildService();
    const authorization = await createAuthorization(service);
    const exchange = {
      code: authorization.code,
      codeVerifier,
      state,
    };

    await service.exchangeCode(exchange);
    await expect(service.exchangeCode(exchange)).rejects.toThrow(
      'Invalid desktop authorization code',
    );

    expect(apiKeysService.createWithKey).toHaveBeenCalledTimes(1);
    expect(betterAuthService.createDesktopSessionCookie).toHaveBeenCalledTimes(
      1,
    );
  });

  it('leaves one live session and key after concurrent exchanges', async () => {
    const { apiKeysService, issuedSessionTokens, service } = buildService();
    const authorization = await createAuthorization(service);
    const exchange = {
      code: authorization.code,
      codeVerifier,
      state,
    };

    const results = await Promise.allSettled([
      service.exchangeCode(exchange),
      service.exchangeCode(exchange),
    ]);

    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
    expect(apiKeysService.createWithKey).toHaveBeenCalledTimes(1);
    expect(issuedSessionTokens.size).toBe(1);
  });

  it('creates the Better Auth session while no transaction is open', async () => {
    const { betterAuthService, prisma, service } = buildService();
    const authorization = await createAuthorization(service);
    const runTransaction = vi
      .mocked(prisma.$transaction)
      .getMockImplementation();
    let openTransactions = 0;
    vi.mocked(prisma.$transaction).mockImplementation(async (...args) => {
      openTransactions += 1;
      try {
        return await runTransaction?.(...args);
      } finally {
        openTransactions -= 1;
      }
    });
    const createSession = vi
      .mocked(betterAuthService.createDesktopSessionCookie)
      .getMockImplementation();
    let openWhenSessionCreated: number | undefined;
    vi.mocked(betterAuthService.createDesktopSessionCookie).mockImplementation(
      async (id) => {
        openWhenSessionCreated = openTransactions;
        return (await createSession?.(id)) ?? null;
      },
    );

    await service.exchangeCode({
      code: authorization.code,
      codeVerifier,
      state,
    });

    expect(openWhenSessionCreated).toBe(0);
  });

  it('revokes the Better Auth session when API-key creation fails', async () => {
    const apiKeyError = new Error('API key store unavailable');
    const {
      apiKeysService,
      betterAuthService,
      issuedSessionTokens,
      logger,
      service,
    } = buildService({ apiKeyError });
    const authorization = await createAuthorization(service);

    await expect(
      service.exchangeCode({
        code: authorization.code,
        codeVerifier,
        state,
      }),
    ).rejects.toBe(apiKeyError);

    expect(apiKeysService.createWithKey).toHaveBeenCalledTimes(1);
    expect(betterAuthService.revokeDesktopSession).toHaveBeenCalledWith(
      'better-auth-session-token-1',
    );
    expect(issuedSessionTokens.size).toBe(0);
    expect(logger.warn).toHaveBeenCalledWith(
      'Revoked Better Auth desktop session after a failed code exchange',
      expect.objectContaining({ userId }),
    );
  });

  it('keeps the code usable when API-key creation fails, then exchanges it once', async () => {
    const { apiKeysService, issuedSessionTokens, service } = buildService();
    const authorization = await createAuthorization(service);
    const exchange = { code: authorization.code, codeVerifier, state };
    vi.mocked(apiKeysService.createWithKey).mockRejectedValueOnce(
      new Error('database blip'),
    );

    await expect(service.exchangeCode(exchange)).rejects.toThrow(
      'database blip',
    );
    expect(issuedSessionTokens.size).toBe(0);

    await expect(service.exchangeCode(exchange)).resolves.toMatchObject({
      token: 'gf_desktop_key',
    });
    expect(issuedSessionTokens.size).toBe(1);
    await expect(service.exchangeCode(exchange)).rejects.toThrow(
      'Invalid desktop authorization code',
    );
  });

  it('keeps the code usable when Better Auth is unavailable for the first try', async () => {
    const { betterAuthService, service } = buildService();
    const authorization = await createAuthorization(service);
    const exchange = { code: authorization.code, codeVerifier, state };
    vi.mocked(
      betterAuthService.createDesktopSessionCookie,
    ).mockResolvedValueOnce(null);

    await expect(service.exchangeCode(exchange)).rejects.toThrow(
      'Better Auth is required to create a desktop session',
    );
    await expect(service.exchangeCode(exchange)).resolves.toMatchObject({
      token: 'gf_desktop_key',
    });
  });

  it('still answers with the credentials when the cache cannot be invalidated after commit', async () => {
    const { apiKeysService, logger, service } = buildService();
    const authorization = await createAuthorization(service);
    vi.mocked(apiKeysService.invalidateRotationCaches).mockRejectedValueOnce(
      new Error('redis down'),
    );

    await expect(
      service.exchangeCode({ code: authorization.code, codeVerifier, state }),
    ).resolves.toMatchObject({ token: 'gf_desktop_key' });
    expect(logger.error).toHaveBeenCalled();
  });

  it('issues an ordinary mobile session without a persistent API key', async () => {
    mockGetIsSuperAdmin.mockReturnValue(false);
    const { apiKeysService, betterAuthService, service } = buildService();
    const { code } = await createAuthorization(service);
    const result = await service.exchangeCode(
      { code, codeVerifier, mobileSession: true, state },
      DEVICE,
    );
    expect(betterAuthService.createDesktopSessionCookie).toHaveBeenCalledWith(
      userId,
      DEVICE,
    );
    expect(result).toMatchObject({ session: desktopCookie, token: '' });
    expect(apiKeysService.createWithKey).not.toHaveBeenCalled();
  });

  it('returns only an unnamed session, with no API key, for a super admin session-only exchange', async () => {
    mockGetIsSuperAdmin.mockReturnValue(true);
    const { apiKeysService, betterAuthService, service } = buildService();
    const authorization = await createAuthorization(service);

    const result = await service.exchangeCode(
      { code: authorization.code, codeVerifier, sessionOnly: true, state },
      DEVICE,
    );

    expect(result.token).toBe('');
    expect(result.session).toEqual(desktopCookie);
    expect(betterAuthService.createDesktopSessionCookie).toHaveBeenCalledWith(
      userId,
      undefined,
    );
    expect(apiKeysService.createWithKey).not.toHaveBeenCalled();
  });

  it('refuses a session-only exchange for a code issued to a non-admin', async () => {
    const { apiKeysService, betterAuthService, service } = buildService();
    const authorization = await createAuthorization(service);

    await expect(
      service.exchangeCode({
        code: authorization.code,
        codeVerifier,
        sessionOnly: true,
        state,
      }),
    ).rejects.toThrow('Super admin access required');

    expect(betterAuthService.createDesktopSessionCookie).not.toHaveBeenCalled();
    expect(apiKeysService.createWithKey).not.toHaveBeenCalled();
  });

  it('fails cleanly when Better Auth is disabled', async () => {
    const { apiKeysService, betterAuthService, service } = buildService({
      isBetterAuthDisabled: true,
    });
    const authorization = await createAuthorization(service);

    await expect(
      service.exchangeCode({
        code: authorization.code,
        codeVerifier,
        state,
      }),
    ).rejects.toThrow('Better Auth is required to create a desktop session');

    expect(apiKeysService.createWithKey).not.toHaveBeenCalled();
    expect(betterAuthService.revokeDesktopSession).not.toHaveBeenCalled();
  });
});
