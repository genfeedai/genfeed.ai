import { PlatformRole } from '@genfeedai/contracts';
import type { BetterAuthOptions } from 'better-auth';
import { parseUserInput } from 'better-auth/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyEmailVerificationPolicy,
  assertSignupMagicLinkCanCreateUser,
  buildBetterAuthAdminOptions,
  buildBetterAuthAdvancedOptions,
  buildBetterAuthDashOptions,
  buildBetterAuthDashPlugin,
  buildBetterAuthMagicLinkOptions,
  buildBetterAuthOrganizationOptions,
  buildBetterAuthUserDatabaseHooks,
  buildRateLimitStorage,
  CAPTCHA_PROTECTED_ENDPOINTS,
  createBetterAuthInstance,
  RATE_LIMIT_TTL_SECONDS,
  resolveBetterAuthJwtAccess,
  resolveBetterAuthJwtIsSuperAdmin,
  resolveBetterAuthJwtOrganizationId,
  SIGN_UP_MAGIC_LINK_EXISTING_USER_MESSAGE,
} from './better-auth.factory';
import type {
  IBetterAuthRateLimitStore,
  ICreateBetterAuthOptions,
} from './better-auth.types';
import { buildBetterAuthEmailPasswordOptions } from './better-auth-email-password.util';
import {
  assertImpersonationTargetHasWorkspace,
  UNCLAIMED_WORKSPACE_IMPERSONATION_MESSAGE,
} from './better-auth-impersonation.util';
import {
  createFakeRateLimitRedis,
  type IFakeRateLimitRedis,
} from './better-auth-rate-limit.testing';
import { buildRedisRateLimitStore } from './better-auth-rate-limit.util';
import { betterAuthUserAdditionalFields } from './better-auth-user-fields';

type PrismaForBetterAuth = ICreateBetterAuthOptions['prisma'];

function requireUserCreateHooks(
  onUserCreated?: ICreateBetterAuthOptions['onUserCreated'],
  shouldBlockDisposableEmail?: ICreateBetterAuthOptions['shouldBlockDisposableEmail'],
) {
  const createHooks = buildBetterAuthUserDatabaseHooks(
    onUserCreated,
    shouldBlockDisposableEmail,
  ).user?.create;
  const before = createHooks?.before;
  const after = createHooks?.after;
  if (!before || !after) {
    throw new Error('Better Auth user-create hooks are required');
  }
  return {
    after: (user: Parameters<typeof after>[0]) => after(user, null),
    before: (user: Parameters<typeof before>[0]) => before(user, null),
  };
}

function createPrismaMock() {
  return {
    member: {
      findFirst: vi.fn(),
    },
    organization: {
      findFirst: vi.fn(),
    },
    role: {
      findFirst: vi.fn(),
    },
    user: {
      findFirst: vi.fn(),
    },
  };
}

describe('resolveBetterAuthJwtOrganizationId', () => {
  it('prefers lastUsedOrganizationId when the user can access it', async () => {
    const prisma = createPrismaMock();
    prisma.user.findFirst.mockResolvedValue({
      lastUsedOrganizationId: 'org_active',
    });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org_active' });

    await expect(
      resolveBetterAuthJwtOrganizationId(
        prisma as unknown as PrismaForBetterAuth,
        'user_1',
      ),
    ).resolves.toBe('org_active');

    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      select: { lastUsedOrganizationId: true },
      where: { id: 'user_1', isDeleted: false },
    });
    expect(prisma.organization.findFirst).toHaveBeenCalledWith({
      select: { id: true },
      where: {
        id: 'org_active',
        isDeleted: false,
        members: {
          some: {
            isActive: true,
            isDeleted: false,
            userId: 'user_1',
          },
        },
      },
    });
    expect(prisma.member.findFirst).not.toHaveBeenCalled();
  });

  it('falls back to an active membership when lastUsedOrganizationId is stale', async () => {
    const prisma = createPrismaMock();
    prisma.user.findFirst.mockResolvedValue({
      lastUsedOrganizationId: 'org_stale',
    });
    prisma.organization.findFirst.mockResolvedValue(null);
    prisma.member.findFirst.mockResolvedValue({
      organizationId: 'org_member',
    });

    await expect(
      resolveBetterAuthJwtOrganizationId(
        prisma as unknown as PrismaForBetterAuth,
        'user_2',
      ),
    ).resolves.toBe('org_member');

    expect(prisma.organization.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.member.findFirst).toHaveBeenCalledWith({
      orderBy: { createdAt: 'asc' },
      select: { organizationId: true },
      where: {
        isActive: true,
        isDeleted: false,
        organization: { isDeleted: false },
        userId: 'user_2',
      },
    });
  });

  it('falls back to an active membership organization when the user owns none', async () => {
    const prisma = createPrismaMock();
    prisma.user.findFirst.mockResolvedValue({
      lastUsedOrganizationId: null,
    });
    prisma.member.findFirst.mockResolvedValue({
      organizationId: 'org_member',
    });

    await expect(
      resolveBetterAuthJwtOrganizationId(
        prisma as unknown as PrismaForBetterAuth,
        'user_3',
      ),
    ).resolves.toBe('org_member');

    expect(prisma.organization.findFirst).not.toHaveBeenCalled();
    expect(prisma.member.findFirst).toHaveBeenCalledWith({
      orderBy: { createdAt: 'asc' },
      select: { organizationId: true },
      where: {
        isActive: true,
        isDeleted: false,
        organization: { isDeleted: false },
        userId: 'user_3',
      },
    });
  });

  it('returns undefined when no accessible organization exists', async () => {
    const prisma = createPrismaMock();
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.organization.findFirst.mockResolvedValue(null);
    prisma.member.findFirst.mockResolvedValue(null);

    await expect(
      resolveBetterAuthJwtOrganizationId(
        prisma as unknown as PrismaForBetterAuth,
        'user_4',
      ),
    ).resolves.toBeUndefined();

    expect(prisma.organization.findFirst).not.toHaveBeenCalled();
    expect(prisma.member.findFirst).not.toHaveBeenCalled();
  });
});

describe('resolveBetterAuthJwtIsSuperAdmin', () => {
  it('derives signed superadmin compatibility claims from platformRole', async () => {
    const prisma = createPrismaMock();
    prisma.user.findFirst.mockResolvedValue({
      platformRole: 'SUPERADMIN',
    });

    await expect(
      resolveBetterAuthJwtIsSuperAdmin(
        prisma as unknown as PrismaForBetterAuth,
        'user_superadmin',
      ),
    ).resolves.toBe(true);

    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      select: { platformRole: true },
      where: { id: 'user_superadmin', isDeleted: false },
    });
  });

  it('does not grant superadmin for default platform users', async () => {
    const prisma = createPrismaMock();
    prisma.user.findFirst.mockResolvedValue({
      platformRole: 'USER',
    });

    await expect(
      resolveBetterAuthJwtIsSuperAdmin(
        prisma as unknown as PrismaForBetterAuth,
        'user_org_admin',
      ),
    ).resolves.toBe(false);
  });
});

describe('resolveBetterAuthJwtAccess', () => {
  it('resolves active organization and superadmin compatibility from one user lookup', async () => {
    const prisma = createPrismaMock();
    prisma.user.findFirst.mockResolvedValue({
      lastUsedOrganizationId: 'org_active',
      platformRole: 'SUPERADMIN',
    });
    prisma.organization.findFirst.mockResolvedValue({ id: 'org_active' });

    await expect(
      resolveBetterAuthJwtAccess(
        prisma as unknown as PrismaForBetterAuth,
        'user_superadmin',
      ),
    ).resolves.toEqual({
      isSuperAdmin: true,
      organizationId: 'org_active',
    });

    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      select: { lastUsedOrganizationId: true, platformRole: true },
      where: { id: 'user_superadmin', isDeleted: false },
    });
  });

  it('fails closed when the user is missing or soft-deleted', async () => {
    const prisma = createPrismaMock();
    prisma.user.findFirst.mockResolvedValue(null);

    await expect(
      resolveBetterAuthJwtAccess(
        prisma as unknown as PrismaForBetterAuth,
        'user_deleted',
      ),
    ).resolves.toEqual({ isSuperAdmin: false });

    expect(prisma.organization.findFirst).not.toHaveBeenCalled();
    expect(prisma.member.findFirst).not.toHaveBeenCalled();
  });
});

describe('buildBetterAuthOrganizationOptions', () => {
  it('maps Better Auth organization tables onto Genfeed ownership fields', () => {
    const options = buildBetterAuthOrganizationOptions(
      createPrismaMock() as unknown as PrismaForBetterAuth,
    );

    expect(options.creatorRole).toBe('admin');
    expect(options.disableOrganizationDeletion).toBe(true);
    expect(options.requireEmailVerificationOnInvitation).toBe(true);
    expect(options.schema?.session?.fields?.activeOrganizationId).toBe(
      'activeOrganizationId',
    );
    expect(options.schema?.organization?.modelName).toBe('organization');
    expect(options.schema?.organization?.fields?.name).toBe('label');
    expect(options.schema?.organization?.fields?.logo).toBe(
      'authProviderLogoUrl',
    );
    expect(options.schema?.member?.modelName).toBe('member');
    expect(options.schema?.member?.fields?.role).toBe('roleKey');
    expect(options.schema?.member?.additionalFields?.roleId).toMatchObject({
      references: { field: 'id', model: 'role' },
      required: true,
      type: 'string',
    });
    expect(options.schema?.invitation?.modelName).toBe('invitation');
    expect(options.schema?.invitation?.fields?.role).toBe('roleKey');
    expect(options.schema?.invitation?.fields?.status).toBe('status');
  });

  it('fills required Genfeed organization fields before plugin organization creation', async () => {
    const options = buildBetterAuthOrganizationOptions(
      createPrismaMock() as unknown as PrismaForBetterAuth,
    );

    const result = await options.organizationHooks?.beforeCreateOrganization?.({
      organization: { name: 'Acme', slug: 'acme' },
      user: { id: 'user_1' } as never,
    });

    expect(result).toEqual({
      data: {
        category: 'BUSINESS',
        isDeleted: false,
        isSelected: false,
        name: 'Acme',
        slug: 'acme',
        userId: 'user_1',
      },
    });
  });

  it('rejects Better Auth add-member so a BA org role cannot grant a Genfeed Role', async () => {
    const prisma = createPrismaMock();
    const options = buildBetterAuthOrganizationOptions(
      prisma as unknown as PrismaForBetterAuth,
    );

    await expect(
      options.organizationHooks?.beforeAddMember?.({
        member: {
          organizationId: 'org_1',
          role: 'owner',
          userId: 'user_1',
        },
        organization: { id: 'org_1' } as never,
        user: { id: 'user_1' } as never,
      }),
    ).rejects.toThrow('Genfeed owns organization membership');

    // No Role is ever resolved/written through the BA path.
    expect(prisma.role.findFirst).not.toHaveBeenCalled();
  });

  it('rejects Better Auth member role changes so escalation cannot bypass RolesGuard', async () => {
    const prisma = createPrismaMock();
    const options = buildBetterAuthOrganizationOptions(
      prisma as unknown as PrismaForBetterAuth,
    );

    await expect(
      options.organizationHooks?.beforeUpdateMemberRole?.({
        member: {
          id: 'member_1',
          organizationId: 'org_1',
          role: 'member',
          userId: 'user_1',
        } as never,
        newRole: 'owner',
        organization: { id: 'org_1' } as never,
        user: { id: 'user_1' } as never,
      }),
    ).rejects.toThrow('Genfeed owns organization membership');
    expect(prisma.role.findFirst).not.toHaveBeenCalled();
  });

  it('rejects Better Auth invitation creation because Genfeed owns invites', async () => {
    const options = buildBetterAuthOrganizationOptions(
      createPrismaMock() as unknown as PrismaForBetterAuth,
    );

    await expect(
      options.organizationHooks?.beforeCreateInvitation?.({
        invitation: {
          email: 'user@example.com',
          inviterId: 'user_1',
          organizationId: 'org_1',
          role: 'member',
        },
        inviter: { id: 'user_1' } as never,
        organization: { id: 'org_1' } as never,
      }),
    ).rejects.toThrow(
      'Genfeed InvitationService owns organization invitations',
    );
  });
});

describe('buildBetterAuthAdminOptions', () => {
  it('gates Better Auth admin capability on the existing platformRole column', () => {
    const options = buildBetterAuthAdminOptions();

    expect(options.adminRoles).toEqual([PlatformRole.SUPERADMIN]);
    // The plugin's user-create hook writes defaultRole through the field
    // mapping into the PlatformRole enum column — it must be a valid enum
    // value or every first-time sign-up fails at the Prisma write.
    expect(options.defaultRole).toBe(PlatformRole.USER);
    const userFields = options.schema?.user?.fields;
    expect(
      userFields && 'role' in userFields ? userFields.role : undefined,
    ).toBe('platformRole');
    expect(Object.keys(options.roles ?? {}).sort()).toEqual([
      PlatformRole.SUPERADMIN,
      PlatformRole.USER,
    ]);
    // 1h default impersonation-session expiry is intentional — no override.
    expect(options.impersonationSessionDuration).toBeUndefined();
    expect(options.allowImpersonatingAdmins).toBeUndefined();
  });

  it('grants impersonation to SUPERADMIN and no admin permission to USER', () => {
    const options = buildBetterAuthAdminOptions();
    const superAdminRole = options.roles?.[PlatformRole.SUPERADMIN];
    const userRole = options.roles?.[PlatformRole.USER];

    expect(superAdminRole?.authorize({ user: ['impersonate'] }).success).toBe(
      true,
    );
    // Superadmins cannot impersonate each other (impersonate-admins withheld).
    expect(
      superAdminRole?.authorize({ user: ['impersonate-admins'] }).success,
    ).toBe(false);
    expect(userRole?.authorize({ user: ['impersonate'] }).success).toBe(false);
    expect(userRole?.authorize({ user: ['list'] }).success).toBe(false);
  });
});

describe('buildBetterAuthDashOptions', () => {
  it('enables activity tracking for dashboard-connected deployments', () => {
    expect(buildBetterAuthDashOptions('better_auth_api_key')).toEqual({
      activityTracking: { enabled: true },
      apiKey: 'better_auth_api_key',
    });
  });
});

describe('buildBetterAuthDashPlugin', () => {
  it.each(['create', 'update'] as const)(
    'rejects client-supplied activity timestamps during user %s',
    (action) => {
      const options = {
        plugins: [buildBetterAuthDashPlugin('better_auth_api_key')],
      } satisfies BetterAuthOptions;

      expect(() =>
        parseUserInput(
          options,
          { lastActiveAt: new Date('2099-01-01T00:00:00.000Z') },
          action,
        ),
      ).toThrow('lastActiveAt is not allowed to be set');
    },
  );
});

describe('Turnstile signup captcha', () => {
  it('protects only the endpoints that can create an account', () => {
    expect(CAPTCHA_PROTECTED_ENDPOINTS).toEqual([
      '/sign-up/email',
      '/sign-in/magic-link',
    ]);
  });

  it('installs the captcha plugin only when a secret is configured', () => {
    const source = createBetterAuthInstance.toString();

    expect(source).toMatch(/turnstileSecretKey\s*\?/);
    expect(source).toContain('cloudflare-turnstile');
    expect(source).toContain('CAPTCHA_PROTECTED_ENDPOINTS');
  });
});

describe('buildBetterAuthUserDatabaseHooks', () => {
  it('generates a URL-safe handle when first-time user creation has none', async () => {
    const hooks = requireUserCreateHooks();

    const result = await hooks.before({
      email: 'New.User+Test@example.com',
      name: 'New User',
    } as never);

    expect(result).toEqual({
      data: expect.objectContaining({
        email: 'New.User+Test@example.com',
        handle: expect.stringMatching(/^new-user-test-[0-9a-f]{8}$/),
        name: 'New User',
      }),
    });
  });

  it('refuses a throwaway email when disposable signups are blocked', async () => {
    const hooks = requireUserCreateHooks(undefined, () => true);

    await expect(
      hooks.before({ email: 'farmer@mailinator.com' } as never),
    ).rejects.toMatchObject({ body: { code: 'DISPOSABLE_EMAIL' } });
  });

  it('lets a throwaway email through where the free trial does not exist', async () => {
    const hooks = requireUserCreateHooks(undefined, () => false);

    await expect(
      hooks.before({ email: 'farmer@mailinator.com' } as never),
    ).resolves.toEqual({
      data: expect.objectContaining({ email: 'farmer@mailinator.com' }),
    });
  });

  it('still accepts an ordinary email when disposable signups are blocked', async () => {
    const hooks = requireUserCreateHooks(undefined, () => true);

    await expect(
      hooks.before({ email: 'person@genfeed.ai' } as never),
    ).resolves.toEqual({
      data: expect.objectContaining({ email: 'person@genfeed.ai' }),
    });
  });

  it('preserves an existing handle', async () => {
    const hooks = requireUserCreateHooks();
    const user = {
      email: 'existing@example.com',
      handle: 'existing-handle',
    };

    await expect(hooks.before(user as never)).resolves.toEqual({
      data: user,
    });
  });

  it('passes the canonical user id and email to provisioning', async () => {
    const onUserCreated = vi.fn().mockResolvedValue(undefined);
    const hooks = requireUserCreateHooks(onUserCreated);

    await hooks.after({
      email: 'new@example.com',
      id: 'user_canonical',
      image: 'https://lh3.googleusercontent.com/a/photo',
      name: 'Jane Doe',
    } as never);

    expect(onUserCreated).toHaveBeenCalledWith({
      avatar: 'https://lh3.googleusercontent.com/a/photo',
      email: 'new@example.com',
      name: 'Jane Doe',
      userId: 'user_canonical',
    });
  });

  it('awaits provisioning and propagates failures', async () => {
    const provisioningError = new Error('provisioning failed');
    const onUserCreated = vi.fn().mockRejectedValue(provisioningError);
    const hooks = requireUserCreateHooks(onUserCreated);

    await expect(
      hooks.after({
        email: 'new@example.com',
        id: 'user_canonical',
      } as never),
    ).rejects.toBe(provisioningError);
  });

  it('normalizes a missing provisioning email to null', async () => {
    const onUserCreated = vi.fn().mockResolvedValue(undefined);
    const hooks = requireUserCreateHooks(onUserCreated);

    await hooks.after({ id: 'user_without_email' } as never);

    expect(onUserCreated).toHaveBeenCalledWith({
      avatar: null,
      email: null,
      name: null,
      userId: 'user_without_email',
    });
  });

  it('does not require a provisioning callback', async () => {
    const hooks = requireUserCreateHooks();

    await expect(
      hooks.after({
        email: 'new@example.com',
        id: 'user_without_callback',
      } as never),
    ).resolves.toBeUndefined();
  });
});

describe('assertImpersonationTargetHasWorkspace', () => {
  // The first organization lookup is the user's active workspace, the second
  // the unclaimed prepared workspace.
  function prismaFor(options: { member?: unknown; pending?: unknown }) {
    return {
      organization: {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(options.member ?? null)
          .mockResolvedValueOnce(options.pending ?? null),
      },
    } as unknown as PrismaForBetterAuth;
  }

  it('refuses a user whose prepared workspace invitation is still pending', async () => {
    await expect(
      assertImpersonationTargetHasWorkspace(
        prismaFor({ pending: { id: 'org_prepared' } }),
        'user_unclaimed',
      ),
    ).rejects.toMatchObject({
      body: expect.objectContaining({
        code: 'WORKSPACE_INVITATION_PENDING',
        message: UNCLAIMED_WORKSPACE_IMPERSONATION_MESSAGE,
      }),
      status: 'BAD_REQUEST',
    });
  });

  it('allows a user with an active membership even when a handoff row exists', async () => {
    await expect(
      assertImpersonationTargetHasWorkspace(
        prismaFor({ member: { id: 'member_1' }, pending: { id: 'org_1' } }),
        'user_claimed',
      ),
    ).resolves.toBeUndefined();
  });

  it('allows a user with no membership and no pending handoff', async () => {
    await expect(
      assertImpersonationTargetHasWorkspace(prismaFor({}), 'user_plain'),
    ).resolves.toBeUndefined();
  });
});

describe('assertSignupMagicLinkCanCreateUser', () => {
  it('does not query for normal login magic links', async () => {
    const prisma = createPrismaMock();

    await expect(
      assertSignupMagicLinkCanCreateUser({
        email: 'existing@example.com',
        prisma: prisma as unknown as PrismaForBetterAuth,
      }),
    ).resolves.toBeUndefined();

    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('allows signup magic links for emails without an active user', async () => {
    const prisma = createPrismaMock();
    prisma.user.findFirst.mockResolvedValue(null);

    await expect(
      assertSignupMagicLinkCanCreateUser({
        email: ' New@Example.com ',
        metadata: { intent: 'signup' },
        prisma: prisma as unknown as PrismaForBetterAuth,
      }),
    ).resolves.toBeUndefined();

    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      select: { id: true },
      where: {
        email: { equals: 'new@example.com', mode: 'insensitive' },
        isDeleted: false,
      },
    });
  });

  it('rejects signup magic links when the email already belongs to a user', async () => {
    const prisma = createPrismaMock();
    prisma.user.findFirst.mockResolvedValue({ id: 'user_existing' });

    await expect(
      assertSignupMagicLinkCanCreateUser({
        email: 'existing@example.com',
        metadata: { intent: 'signup' },
        prisma: prisma as unknown as PrismaForBetterAuth,
      }),
    ).rejects.toMatchObject({
      body: expect.objectContaining({
        code: 'USER_ALREADY_EXISTS',
        message: SIGN_UP_MAGIC_LINK_EXISTING_USER_MESSAGE,
      }),
      status: 'BAD_REQUEST',
    });
  });
});

/** The production store over an in-memory Redis that runs the script atomically. */
function createFakeRateLimitStore(): IBetterAuthRateLimitStore & {
  readonly redis: IFakeRateLimitRedis;
} {
  const redis = createFakeRateLimitRedis();
  return {
    ...buildRedisRateLimitStore({ instance: redis, isReady: true }),
    redis,
  };
}

const RATE_LIMIT_RULE = { max: 3, window: 10 };

describe('buildRateLimitStorage', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('allows requests up to the rule max, then denies with a retry hint', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-27T12:00:00.000Z'));
    const storage = buildRateLimitStorage(createFakeRateLimitStore());

    for (let attempt = 0; attempt < RATE_LIMIT_RULE.max; attempt += 1) {
      expect(await storage.consume('ip:1.2.3.4', RATE_LIMIT_RULE)).toEqual({
        allowed: true,
        retryAfter: null,
      });
    }

    vi.advanceTimersByTime(4_000);

    expect(await storage.consume('ip:1.2.3.4', RATE_LIMIT_RULE)).toEqual({
      allowed: false,
      retryAfter: 6,
    });
  });

  it('starts a fresh window once the rule window has elapsed', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-27T12:00:00.000Z'));
    const storage = buildRateLimitStorage(createFakeRateLimitStore());

    for (let attempt = 0; attempt < RATE_LIMIT_RULE.max; attempt += 1) {
      await storage.consume('ip:1.2.3.4', RATE_LIMIT_RULE);
    }
    vi.advanceTimersByTime(RATE_LIMIT_RULE.window * 1_000);

    expect(await storage.consume('ip:1.2.3.4', RATE_LIMIT_RULE)).toEqual({
      allowed: true,
      retryAfter: null,
    });
  });

  it('namespaces keys and applies a TTL so idle counters self-expire', async () => {
    const store = createFakeRateLimitStore();
    const storage = buildRateLimitStorage(store);

    await storage.consume('ip:1.2.3.4', RATE_LIMIT_RULE);

    const key = 'ba:ratelimit:ip:1.2.3.4';
    expect(JSON.parse(store.redis.entries.get(key) ?? 'null')).toMatchObject({
      count: 1,
      key: 'ip:1.2.3.4',
    });
    expect(store.redis.ttls.get(key)).toBe(RATE_LIMIT_TTL_SECONDS);
  });

  it('counts every request of a concurrent burst', async () => {
    const store = createFakeRateLimitStore();
    const storage = buildRateLimitStorage(store);
    const burst = { max: 50, window: 10 };

    const decisions = await Promise.all(
      Array.from({ length: 20 }, () => storage.consume('ip:1.2.3.4', burst)),
    );

    expect(decisions.every((decision) => decision.allowed)).toBe(true);
    expect(
      JSON.parse(store.redis.entries.get('ba:ratelimit:ip:1.2.3.4') ?? 'null'),
    ).toMatchObject({ count: 20 });
  });

  it('denies the requests of a concurrent burst beyond the max', async () => {
    const storage = buildRateLimitStorage(createFakeRateLimitStore());

    const decisions = await Promise.all(
      Array.from({ length: 10 }, () =>
        storage.consume('ip:1.2.3.4', RATE_LIMIT_RULE),
      ),
    );

    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(
      RATE_LIMIT_RULE.max,
    );
  });

  it('counts each key separately', async () => {
    const storage = buildRateLimitStorage(createFakeRateLimitStore());

    for (let attempt = 0; attempt < RATE_LIMIT_RULE.max; attempt += 1) {
      await storage.consume('ip:1.2.3.4', RATE_LIMIT_RULE);
    }

    expect(await storage.consume('ip:5.6.7.8', RATE_LIMIT_RULE)).toEqual({
      allowed: true,
      retryAfter: null,
    });
  });

  it('fails open when the store throws', async () => {
    const storage = buildRateLimitStorage({
      consume: async () => {
        throw new Error('redis down');
      },
    });

    expect(await storage.consume('ip:1.2.3.4', RATE_LIMIT_RULE)).toEqual({
      allowed: true,
      retryAfter: null,
    });
  });

  it('fails open when the cache is unavailable', async () => {
    const storage = buildRateLimitStorage(
      buildRedisRateLimitStore({
        instance: createFakeRateLimitRedis(),
        isReady: false,
      }),
    );

    expect(await storage.consume('ip:1.2.3.4', RATE_LIMIT_RULE)).toEqual({
      allowed: true,
      retryAfter: null,
    });
  });
});

describe('buildBetterAuthMagicLinkOptions', () => {
  it('hashes stored tokens by default so a database dump cannot replay them', () => {
    const options = buildBetterAuthMagicLinkOptions({
      prisma: createPrismaMock() as unknown as PrismaForBetterAuth,
      sendMagicLink: vi.fn(),
    });

    expect(options.storeToken).toBe('hashed');
  });

  it('accepts plaintext storage for local development sign-in', () => {
    const options = buildBetterAuthMagicLinkOptions({
      prisma: createPrismaMock() as unknown as PrismaForBetterAuth,
      sendMagicLink: vi.fn(),
      storeToken: 'plain',
    });

    expect(options.storeToken).toBe('plain');
  });
});

describe('applyEmailVerificationPolicy', () => {
  it('writes the platform setting onto the options Better Auth reads per request', () => {
    const options: BetterAuthOptions = {
      emailAndPassword: { enabled: true, requireEmailVerification: false },
      emailVerification: { sendOnSignIn: false, sendOnSignUp: false },
    };

    applyEmailVerificationPolicy(options, true);
    expect(options.emailAndPassword?.requireEmailVerification).toBe(true);
    expect(options.emailVerification?.sendOnSignIn).toBe(true);
    expect(options.emailVerification?.sendOnSignUp).toBe(true);

    applyEmailVerificationPolicy(options, false);
    expect(options.emailAndPassword?.requireEmailVerification).toBe(false);
    expect(options.emailVerification?.sendOnSignUp).toBe(false);
  });

  it('leaves absent option groups absent', () => {
    const options: BetterAuthOptions = {};

    applyEmailVerificationPolicy(options, true);

    expect(options).toEqual({});
  });
});

describe('createBetterAuthInstance source', () => {
  it('wires social provider and email-verification options into Better Auth', () => {
    const source = createBetterAuthInstance.toString();

    expect(source).toContain('socialProviders');
    expect(source).toContain('github');
    expect(source).toContain('google');
    expect(source).toContain('requireEmailVerification');
    expect(source).toContain('buildAuthBeforeHook');
    expect(source).toContain('sendVerificationEmail');
    expect(source).toContain('sendResetPassword');
    expect(source).toContain('buildBetterAuthEmailPasswordOptions');
    expect(source).toContain('accountLinking');
    expect(source).toContain('onAPIError');
    expect(source).toContain('skipStateCookieCheck');
    expect(source).toContain('trustedProviders');
    expect(source).toContain('enabled: true');
    expect(source).toContain('rateLimit');
    expect(source).toContain('/reset-password');
    expect(source).toContain('/verify-email');
  });

  it('registers the platform-role-gated admin plugin', () => {
    const source = createBetterAuthInstance.toString();

    expect(source).toMatch(
      /admin\)?\s*\(\s*buildBetterAuthAdminOptions\(\)\s*\)/,
    );
  });

  it('installs the hardened activity tracking dashboard plugin', () => {
    const source = createBetterAuthInstance.toString();

    expect(source).toContain('buildBetterAuthDashPlugin(apiKey)');
  });

  it('declares `handle` as a known user field so first-time sign-ups persist it', () => {
    // The `databaseHooks.user.create.before` hook injects a generated `handle`,
    // but Better Auth strips fields it does not know about before the adapter
    // write. Without this `additionalFields` declaration the `handle` value is
    // dropped and every first-time sign-up fails at `db.user.create()` with
    // `Argument 'handle' is missing`, so no session is ever established.
    const source = createBetterAuthInstance.toString();

    expect(source).toContain('betterAuthUserAdditionalFields');
    expect(betterAuthUserAdditionalFields.handle).toEqual({
      input: false,
      required: false,
      type: 'string',
    });
    expect(source).toMatch(
      /databaseHooks:\s*buildBetterAuthUserDatabaseHooks\(\s*onUserCreated/,
    );
  });

  it('stores plaintext magic-link tokens only in development', () => {
    const source = createBetterAuthInstance.toString();

    expect(source).toMatch(/process\.env\.NODE_ENV === ['"]development['"]/);
    expect(source).toMatch(/['"]plain['"]/);
    expect(source).toMatch(/['"]hashed['"]/);
  });
});

describe('buildBetterAuthAdvancedOptions', () => {
  it('generates canonical UUIDs for Better Auth records', () => {
    expect(buildBetterAuthAdvancedOptions({})).toEqual({
      database: { generateId: 'uuid' },
    });
  });

  it('enables database joins only when experimentalJoins is set', () => {
    expect(
      buildBetterAuthAdvancedOptions({ experimentalJoins: true }).database,
    ).toEqual({ generateId: 'uuid', joins: true });
    expect(
      buildBetterAuthAdvancedOptions({ experimentalJoins: false }).database,
    ).toEqual({ generateId: 'uuid' });
  });

  it('shares the cookie only when cookieDomain is provided', () => {
    expect(
      buildBetterAuthAdvancedOptions({ cookieDomain: '.genfeed.ai' }),
    ).toEqual({
      crossSubDomainCookies: { domain: '.genfeed.ai', enabled: true },
      database: { generateId: 'uuid' },
    });
  });
});

describe('buildBetterAuthEmailPasswordOptions', () => {
  it('keeps email/password enabled and revokes sessions on password reset', () => {
    const options = buildBetterAuthEmailPasswordOptions({
      sendResetPassword: vi.fn(),
    });

    expect(options.enabled).toBe(true);
    expect(options.revokeSessionsOnPasswordReset).toBe(true);
  });
});

describe('web session identity', () => {
  it('signs the id of the browser session without its bearer secret', async () => {
    const prisma = createPrismaMock();
    prisma.user.findFirst.mockResolvedValue(null);
    const auth = createBetterAuthInstance({
      baseURL: 'https://example.com',
      trustedOrigins: [],
      prisma: prisma as unknown as PrismaForBetterAuth,
      secret: 'test-only-better-auth-session-contract-signing-secret',
      resolveIsEmailVerificationRequired: async () => false,
      sendMagicLink: async () => {},
      sendResetPassword: async () => {},
      sendVerificationEmail: async () => {},
    });
    const plugin = auth.options.plugins?.find(
      (candidate) => candidate.id === 'jwt',
    );
    if (!plugin || !('options' in plugin)) {
      throw new Error('Missing JWT plugin configuration');
    }
    const config = plugin.options as unknown as {
      jwt: { definePayload(input: unknown): Promise<unknown> };
    };
    const payload = await config.jwt.definePayload({
      user: { id: 'user_1' },
      session: { id: 'signed-in-session', token: 'session-secret' },
    });
    expect(payload).toMatchObject({ sid: 'signed-in-session' });
    expect(JSON.stringify(payload)).not.toContain('session-secret');
  });
});
