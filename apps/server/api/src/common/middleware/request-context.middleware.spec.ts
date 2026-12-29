import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const configState = vi.hoisted(() => ({
  betterAuthEnabled: true,
  isSelfHosted: false,
}));

vi.mock('@genfeedai/auth-client/server', () => ({
  isBetterAuthEnabled: () => configState.betterAuthEnabled,
}));

vi.mock('@genfeedai/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/config')>();

  return {
    ...actual,
    isSelfHostedDeployment: () => configState.isSelfHosted,
  };
});

vi.mock('@libs/redis/redis.service', () => ({
  RedisService: vi.fn(),
}));

vi.mock('@libs/logger/logger.service', () => ({
  LoggerService: vi.fn(),
}));

vi.mock(
  '@api/collections/organization-settings/services/organization-settings.service',
  () => ({
    OrganizationSettingsService: vi.fn(),
  }),
);

import { RequestContextMiddleware } from '@api/common/middleware/request-context.middleware';
import { RequestContextCacheService } from '@api/common/services/request-context-cache.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';
import type { NextFunction, Response } from 'express';

function buildUser(
  overrides: Partial<{
    brandId: string;
    id: string;
    isSuperAdmin: boolean;
    organizationId: string;
    stripeSubscriptionStatus: string;
    subscriptionTier: string;
    userId: string;
  }> = {},
) {
  return {
    id: overrides.id ?? 'authProvider_abc123',
    brandId: overrides.brandId ?? 'brand_1',
    isSuperAdmin: overrides.isSuperAdmin ?? false,
    organizationId: overrides.organizationId ?? 'org_1',
    stripeSubscriptionStatus: overrides.stripeSubscriptionStatus ?? 'active',
    subscriptionTier: overrides.subscriptionTier ?? 'scale',
    userId: overrides.userId ?? 'user_1',
  };
}

function buildPublisher(
  overrides: Partial<{
    get: ReturnType<typeof vi.fn>;
    setex: ReturnType<typeof vi.fn>;
    sadd: ReturnType<typeof vi.fn>;
    expire: ReturnType<typeof vi.fn>;
  }> = {},
) {
  return {
    expire: overrides.expire ?? vi.fn().mockResolvedValue(1),
    get: overrides.get ?? vi.fn().mockResolvedValue(null),
    sadd: overrides.sadd ?? vi.fn().mockResolvedValue(1),
    setex: overrides.setex ?? vi.fn().mockResolvedValue('OK'),
  };
}

function buildOrgSettingsService(subscriptionTier: string | null = 'scale') {
  return {
    findOne: vi
      .fn()
      .mockResolvedValue(
        subscriptionTier !== null ? { subscriptionTier } : null,
      ),
  };
}

function buildSubscriptionsService(status: string | null = 'active') {
  return {
    findOne: vi.fn().mockResolvedValue(status !== null ? { status } : null),
  };
}

function buildPrismaService() {
  return {
    brand: {
      findFirst: vi.fn().mockResolvedValue({ id: 'brand_default' }),
    },
    organization: {
      findFirst: vi.fn().mockResolvedValue({ id: 'org_default' }),
    },
    user: {
      findFirst: vi.fn().mockResolvedValue({ id: 'user_default' }),
    },
  };
}

describe('RequestContextMiddleware', () => {
  let middleware: RequestContextMiddleware;
  let redisService: { getPublisher: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    configState.betterAuthEnabled = true;
    configState.isSelfHosted = false;
    redisService = { getPublisher: vi.fn() };
    middleware = new RequestContextMiddleware(
      redisService as unknown as RedisService,
      createMockLogger(),
      buildOrgSettingsService() as never,
      buildSubscriptionsService() as never,
      {} as never,
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('rebuilds a cached context after its organization is invalidated', async () => {
    const strings = new Map<string, string>();
    const sets = new Map<string, Set<string>>();
    const publisher = {
      ...buildPublisher({
        get: vi.fn(async (key: string) => strings.get(key) ?? null),
        sadd: vi.fn(async (key: string, member: string) => {
          sets.set(key, (sets.get(key) ?? new Set()).add(member));
          return 1;
        }),
        setex: vi.fn(async (key: string, _ttl: number, value: string) => {
          strings.set(key, value);
          return 'OK';
        }),
      }),
      smembers: async (key: string) => [...(sets.get(key) ?? [])],
      unlink: async (keys: string | string[]) => {
        for (const key of [keys].flat()) {
          strings.delete(key);
          sets.delete(key);
        }
        return 1;
      },
    };
    redisService.getPublisher.mockReturnValue(publisher);
    const subscriptions = buildSubscriptionsService('active');
    middleware = new RequestContextMiddleware(
      redisService as unknown as RedisService,
      createMockLogger(),
      buildOrgSettingsService() as never,
      subscriptions as never,
      {} as never,
    );
    const hydrate = async () => {
      const req = { user: buildUser() } as {
        context?: { stripeSubscriptionStatus: string };
        user: ReturnType<typeof buildUser>;
      };
      await middleware.hydrate(req as never);
      return req.context?.stripeSubscriptionStatus;
    };

    await expect(hydrate()).resolves.toBe('active');
    subscriptions.findOne.mockResolvedValue({ status: 'canceled' });
    await expect(hydrate()).resolves.toBe('active');

    await new RequestContextCacheService(
      redisService as unknown as RedisService,
      createMockLogger(),
    ).invalidateForOrganization('org_1');

    await expect(hydrate()).resolves.toBe('canceled');
  });

  it('cache hit → returns cached context, no extra set calls', async () => {
    const cachedCtx = {
      brandId: 'brand_1',
      hydratedAt: 12345,
      isSuperAdmin: false,
      organizationId: 'org_1',
      stripeSubscriptionStatus: 'active',
      subscriptionTier: 'scale',
      userId: 'user_1',
    };

    const publisher = buildPublisher({
      get: vi.fn().mockResolvedValue(JSON.stringify(cachedCtx)),
    });
    redisService.getPublisher.mockReturnValue(publisher);

    const req = { user: buildUser() } as never;
    const next: NextFunction = vi.fn();

    await middleware.use(req, {} as Response, next);

    expect((req as { context: unknown }).context).toEqual(cachedCtx);
    expect(publisher.setex).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledOnce();
  });

  it('hydrate() is callable outside the middleware chain and is idempotent', async () => {
    // CombinedAuthGuard re-runs hydration once request.user is known — the
    // Express middleware itself runs before any Nest guard sets the user.
    const publisher = buildPublisher();
    redisService.getPublisher.mockReturnValue(publisher);

    middleware = new RequestContextMiddleware(
      redisService as unknown as RedisService,
      createMockLogger(),
      buildOrgSettingsService('scale') as never,
      buildSubscriptionsService('active') as never,
      {} as never,
    );

    const req = { user: buildUser() } as never;

    await middleware.hydrate(req);
    const firstContext = (req as { context: unknown }).context;
    expect(firstContext).toMatchObject({
      organizationId: 'org_1',
      subscriptionTier: 'scale',
    });

    await middleware.hydrate(req);
    expect((req as { context: unknown }).context).toBe(firstContext);
    expect(publisher.setex).toHaveBeenCalledOnce();
  });

  it('cache miss → hydrates subscriptionTier + stripeSubscriptionStatus from DB', async () => {
    const publisher = buildPublisher();
    redisService.getPublisher.mockReturnValue(publisher);

    middleware = new RequestContextMiddleware(
      redisService as unknown as RedisService,
      createMockLogger(),
      buildOrgSettingsService('scale') as never,
      buildSubscriptionsService('active') as never,
      {} as never,
    );

    const req = {
      user: buildUser({
        brandId: 'brand_1',
        isSuperAdmin: false,
        organizationId: 'org_1',
        // Stale legacy auth provider metadata — should be overridden by DB
        stripeSubscriptionStatus: 'canceled',
        subscriptionTier: 'free',
        userId: 'user_1',
      }),
    } as never;
    const next: NextFunction = vi.fn();

    await middleware.use(req, {} as Response, next);

    const ctx = (req as { context: unknown }).context as Record<
      string,
      unknown
    >;
    expect(ctx.userId).toBe('user_1');
    expect(ctx.organizationId).toBe('org_1');
    expect(ctx.isSuperAdmin).toBe(false);
    // DB values win over stale legacy auth provider metadata
    expect(ctx.subscriptionTier).toBe('scale');
    expect(ctx.stripeSubscriptionStatus).toBe('active');
    expect(publisher.setex).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledOnce();
  });

  it('Redis read fails → builds the context from the database', async () => {
    const publisher = buildPublisher({
      get: vi.fn().mockRejectedValue(new Error('Connection is closed.')),
    });
    redisService.getPublisher.mockReturnValue(publisher);

    middleware = new RequestContextMiddleware(
      redisService as unknown as RedisService,
      createMockLogger(),
      buildOrgSettingsService('scale') as never,
      buildSubscriptionsService('active') as never,
      {} as never,
    );

    const req = { user: buildUser() } as never;

    await middleware.hydrate(req);

    expect((req as { context: unknown }).context).toMatchObject({
      organizationId: 'org_1',
      stripeSubscriptionStatus: 'active',
      subscriptionTier: 'scale',
      userId: 'user_1',
    });
  });

  it('Redis write fails → still sets the context built from the database', async () => {
    const publisher = buildPublisher({
      setex: vi.fn().mockRejectedValue(new Error('READONLY')),
    });
    redisService.getPublisher.mockReturnValue(publisher);

    middleware = new RequestContextMiddleware(
      redisService as unknown as RedisService,
      createMockLogger(),
      buildOrgSettingsService('scale') as never,
      buildSubscriptionsService('active') as never,
      {} as never,
    );

    const req = { user: buildUser() } as never;

    await middleware.hydrate(req);

    expect((req as { context: unknown }).context).toMatchObject({
      organizationId: 'org_1',
      subscriptionTier: 'scale',
      userId: 'user_1',
    });
  });

  it('DB returns null → falls back to legacy auth provider identity', async () => {
    const publisher = buildPublisher();
    redisService.getPublisher.mockReturnValue(publisher);

    middleware = new RequestContextMiddleware(
      redisService as unknown as RedisService,
      createMockLogger(),
      buildOrgSettingsService(null) as never,
      buildSubscriptionsService(null) as never,
      {} as never,
    );

    const req = {
      user: buildUser({
        brandId: 'brand_1',
        isSuperAdmin: false,
        organizationId: 'org_1',
        stripeSubscriptionStatus: 'active',
        subscriptionTier: 'starter',
        userId: 'user_1',
      }),
    } as never;
    const next: NextFunction = vi.fn();

    await middleware.use(req, {} as Response, next);

    const ctx = (req as { context: unknown }).context as Record<
      string,
      unknown
    >;
    // Falls back to legacy auth provider identity when DB returns null
    expect(ctx.subscriptionTier).toBe('starter');
    expect(ctx.stripeSubscriptionStatus).toBe('active');
    expect(next).toHaveBeenCalledOnce();
  });

  it('unauthenticated request → next() called, no req.context set', async () => {
    const publisher = buildPublisher();
    redisService.getPublisher.mockReturnValue(publisher);

    const req = {} as never;
    const next: NextFunction = vi.fn();

    await middleware.use(req, {} as Response, next);

    expect((req as { context?: unknown }).context).toBeUndefined();
    expect(publisher.get).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledOnce();
  });

  it('isSuperAdmin from identity is false even if bearer JWT claimed true', async () => {
    const publisher = buildPublisher();
    redisService.getPublisher.mockReturnValue(publisher);

    const req = {
      user: buildUser({
        brandId: 'brand_1',
        isSuperAdmin: false, // server-verified false
        organizationId: 'org_1',
        stripeSubscriptionStatus: 'active',
        subscriptionTier: 'basic',
        userId: 'user_1',
      }),
    } as never;
    const next: NextFunction = vi.fn();

    await middleware.use(req, {} as Response, next);

    const ctx = (req as { context: unknown }).context as Record<
      string,
      unknown
    >;
    expect(ctx.isSuperAdmin).toBe(false);
  });

  it.each(['Bearer token', 'Bearer gf_key', 'bEaReR', 'Bearer token extra'])(
    'defers self-hosted context until %s is authenticated',
    async (authorization) => {
      configState.isSelfHosted = true;
      const publisher = buildPublisher();
      redisService.getPublisher.mockReturnValue(publisher);
      const prisma = buildPrismaService();
      middleware = new RequestContextMiddleware(
        redisService as unknown as RedisService,
        createMockLogger(),
        buildOrgSettingsService() as never,
        buildSubscriptionsService() as never,
        prisma as never,
      );
      const req = { headers: { authorization } } as never;
      await middleware.hydrate(req);
      expect((req as { context?: unknown }).context).toBeUndefined();
      expect(publisher.get).not.toHaveBeenCalled();
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      expect(prisma.organization.findFirst).not.toHaveBeenCalled();
      expect(prisma.brand.findFirst).not.toHaveBeenCalled();
    },
  );

  it('hydrates the verified actor after bearer auth instead of the self-hosted default', async () => {
    configState.isSelfHosted = true;
    const publisher = buildPublisher();
    redisService.getPublisher.mockReturnValue(publisher);
    const prisma = buildPrismaService();
    middleware = new RequestContextMiddleware(
      redisService as unknown as RedisService,
      createMockLogger(),
      buildOrgSettingsService() as never,
      buildSubscriptionsService() as never,
      prisma as never,
    );
    const req = {
      headers: { authorization: 'Bearer valid-token' },
      user: undefined as ReturnType<typeof buildUser> | undefined,
    };
    await middleware.hydrate(req as never);
    req.user = buildUser();
    await middleware.hydrate(req as never);
    const hydrated = (req as typeof req & { context: unknown }).context;
    expect(hydrated).toEqual(
      expect.objectContaining({
        userId: 'user_1',
        organizationId: 'org_1',
        brandId: 'brand_1',
        isSuperAdmin: false,
      }),
    );
    expect(publisher.get).toHaveBeenCalledTimes(1);
    expect(publisher.get).toHaveBeenCalledWith('rc:user_1:org_1:brand_1');
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(prisma.organization.findFirst).not.toHaveBeenCalled();
    expect(prisma.brand.findFirst).not.toHaveBeenCalled();
    await middleware.hydrate(req as never);
    expect((req as typeof req & { context: unknown }).context).toBe(hydrated);
    expect(publisher.get).toHaveBeenCalledTimes(1);
  });

  it.each([
    { authorization: undefined, ip: '127.0.0.1' },
    { authorization: 'Basic reverse-proxy', ip: '::1' },
    { authorization: 'Bearer ignored-local-token', ip: '172.18.0.5' },
  ])(
    'preserves the self-hosted fallback with login off for $ip and $authorization',
    async ({ authorization, ip }) => {
      configState.isSelfHosted = true;
      configState.betterAuthEnabled = false;
      const publisher = buildPublisher();
      redisService.getPublisher.mockReturnValue(publisher);
      const prisma = buildPrismaService();

      middleware = new RequestContextMiddleware(
        redisService as unknown as RedisService,
        createMockLogger(),
        buildOrgSettingsService('free') as never,
        buildSubscriptionsService('active') as never,
        prisma as never,
      );

      vi.stubEnv('ADMIN_ALLOWED_IPS', ip);
      const req = { headers: { authorization }, ip } as never;
      const next: NextFunction = vi.fn();

      await middleware.use(req, {} as Response, next);

      expect(prisma.brand.findFirst).toHaveBeenCalledWith({
        where: {
          isDefault: true,
          isDeleted: false,
          organizationId: 'org_default',
        },
      });
      expect((req as { context: unknown }).context).toEqual(
        expect.objectContaining({
          brandId: 'brand_default',
          isSuperAdmin: true,
          organizationId: 'org_default',
          subscriptionTier: 'free',
          userId: 'user_default',
        }),
      );
      expect(publisher.setex).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(Number),
        expect.stringContaining('"brandId":"brand_default"'),
      );
      expect(next).toHaveBeenCalledOnce();
    },
  );

  it.each([
    { enabled: false, headers: {}, ip: '198.51.100.9', label: 'remote peer' },
    {
      enabled: false,
      headers: { 'x-forwarded-for': '198.51.100.9' },
      ip: '127.0.0.1',
      label: 'loopback proxy naming a remote client',
    },
    { enabled: true, headers: {}, ip: '127.0.0.1', label: 'loopback, auth on' },
    {
      enabled: true,
      headers: { authorization: 'Basic reverse-proxy' },
      ip: '172.18.0.5',
      label: 'docker peer, auth on',
    },
  ])(
    'never hydrates the self-hosted default context for a $label',
    async ({ enabled, headers, ip }) => {
      configState.isSelfHosted = true;
      configState.betterAuthEnabled = enabled;
      const publisher = buildPublisher();
      redisService.getPublisher.mockReturnValue(publisher);
      const prisma = buildPrismaService();

      middleware = new RequestContextMiddleware(
        redisService as unknown as RedisService,
        createMockLogger(),
        buildOrgSettingsService('free') as never,
        buildSubscriptionsService('active') as never,
        prisma as never,
      );

      const req = { headers, ip } as never;
      const next: NextFunction = vi.fn();

      await middleware.use(req, {} as Response, next);

      expect((req as { context?: unknown }).context).toBeUndefined();
      expect(publisher.get).not.toHaveBeenCalled();
      expect(prisma.user.findFirst).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledOnce();
    },
  );

  describe('admin IP binding', () => {
    function buildSuperAdminRequest(ip?: string) {
      return {
        headers: {},
        ip,
        user: { ...buildUser(), isSuperAdmin: true },
      };
    }

    it('keeps super-admin for a request from ADMIN_ALLOWED_IPS', async () => {
      vi.stubEnv('ADMIN_ALLOWED_IPS', '203.0.113.7, 10.0.0.1');
      redisService.getPublisher.mockReturnValue(buildPublisher());
      const req = buildSuperAdminRequest('::ffff:203.0.113.7');

      await middleware.hydrate(req as never);

      const hydrated = req as typeof req & {
        context: { isSuperAdmin: boolean };
      };
      expect(hydrated.context.isSuperAdmin).toBe(true);
      expect(hydrated.user.isSuperAdmin).toBe(true);
    });

    it('drops super-admin from context and user for any other IP but caches the role', async () => {
      vi.stubEnv('ADMIN_ALLOWED_IPS', '203.0.113.7');
      const publisher = buildPublisher();
      redisService.getPublisher.mockReturnValue(publisher);
      const req = buildSuperAdminRequest('198.51.100.9');

      await middleware.hydrate(req as never);

      const hydrated = req as typeof req & {
        context: { isSuperAdmin: boolean };
      };
      expect(hydrated.context.isSuperAdmin).toBe(false);
      expect(hydrated.user.isSuperAdmin).toBe(false);
      expect(publisher.setex).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(Number),
        expect.stringContaining('"isSuperAdmin":true'),
      );
    });

    it('drops super-admin when ADMIN_ALLOWED_IPS is empty', async () => {
      vi.stubEnv('ADMIN_ALLOWED_IPS', '');
      redisService.getPublisher.mockReturnValue(buildPublisher());
      const req = buildSuperAdminRequest('127.0.0.1');

      await middleware.hydrate(req as never);

      expect(
        (req as typeof req & { context: { isSuperAdmin: boolean } }).context
          .isSuperAdmin,
      ).toBe(false);
    });

    it('drops super-admin from a cached context served to a blocked IP', async () => {
      vi.stubEnv('ADMIN_ALLOWED_IPS', '203.0.113.7');
      const publisher = buildPublisher();
      publisher.get.mockResolvedValue(
        JSON.stringify({
          brandId: 'brand_1',
          hydratedAt: 1,
          isSuperAdmin: true,
          organizationId: 'org_1',
          stripeSubscriptionStatus: 'active',
          subscriptionTier: 'scale',
          userId: 'user_1',
        }),
      );
      redisService.getPublisher.mockReturnValue(publisher);
      const req = buildSuperAdminRequest('198.51.100.9');

      await middleware.hydrate(req as never);

      expect(
        (req as typeof req & { context: { isSuperAdmin: boolean } }).context
          .isSuperAdmin,
      ).toBe(false);
    });

    it('keeps super-admin for a session when an API key of the same account cached the context first', async () => {
      vi.stubEnv('ADMIN_ALLOWED_IPS', '203.0.113.7');
      const store = new Map<string, string>();
      const publisher = buildPublisher({
        get: vi.fn(async (key: string) => store.get(key) ?? null),
        setex: vi.fn(async (key: string, _ttl: number, value: string) => {
          store.set(key, value);
          return 'OK';
        }),
      });
      redisService.getPublisher.mockReturnValue(publisher);

      const apiKeyRequest = {
        headers: {},
        ip: '203.0.113.7',
        user: { ...buildUser(), isApiKey: true, isSuperAdmin: false },
      };
      await middleware.hydrate(apiKeyRequest as never);

      const sessionRequest = buildSuperAdminRequest('203.0.113.7');
      await middleware.hydrate(sessionRequest as never);

      expect(store.size).toBe(1);
      expect(
        (
          apiKeyRequest as typeof apiKeyRequest & {
            context: { isSuperAdmin: boolean };
          }
        ).context.isSuperAdmin,
      ).toBe(false);
      expect(
        (
          sessionRequest as typeof sessionRequest & {
            context: { isSuperAdmin: boolean };
          }
        ).context.isSuperAdmin,
      ).toBe(true);
    });

    it('never gives an API key super-admin from a context a session cached', async () => {
      vi.stubEnv('ADMIN_ALLOWED_IPS', '203.0.113.7');
      const store = new Map<string, string>();
      const publisher = buildPublisher({
        get: vi.fn(async (key: string) => store.get(key) ?? null),
        setex: vi.fn(async (key: string, _ttl: number, value: string) => {
          store.set(key, value);
          return 'OK';
        }),
      });
      redisService.getPublisher.mockReturnValue(publisher);

      await middleware.hydrate(buildSuperAdminRequest('203.0.113.7') as never);

      const apiKeyRequest = {
        headers: {},
        ip: '203.0.113.7',
        user: { ...buildUser(), isApiKey: true, isSuperAdmin: false },
      };
      await middleware.hydrate(apiKeyRequest as never);

      expect(store.size).toBe(1);
      expect(
        (
          apiKeyRequest as typeof apiKeyRequest & {
            context: { isSuperAdmin: boolean };
          }
        ).context.isSuperAdmin,
      ).toBe(false);
    });

    it('drops super-admin from the self-hosted default context for a blocked IP', async () => {
      vi.stubEnv('ADMIN_ALLOWED_IPS', '203.0.113.7');
      configState.isSelfHosted = true;
      configState.betterAuthEnabled = false;
      const publisher = buildPublisher();
      redisService.getPublisher.mockReturnValue(publisher);
      middleware = new RequestContextMiddleware(
        redisService as unknown as RedisService,
        createMockLogger(),
        buildOrgSettingsService('free') as never,
        buildSubscriptionsService('active') as never,
        buildPrismaService() as never,
      );
      const req = { headers: {}, ip: '172.18.0.5' };

      await middleware.hydrate(req as never);

      expect(
        (req as typeof req & { context: { isSuperAdmin: boolean } }).context
          .isSuperAdmin,
      ).toBe(false);
    });
  });
});
