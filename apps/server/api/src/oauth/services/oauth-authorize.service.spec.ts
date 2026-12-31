import 'reflect-metadata';

import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { buildCodeChallenge } from '@api/auth/shared/pkce.util';
import type { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { TenantContextInterceptor } from '@api/helpers/interceptors/tenant-context/tenant-context.interceptor';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { OAuthAuthorizeController } from '@api/oauth/controllers/oauth-authorize.controller';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isSelfHostedDeployment } from '@genfeedai/config';
import {
  API_KEY_SCOPE_PRESETS,
  MCP_MODULE_SCOPES,
} from '@genfeedai/contracts/constants';
import { PRISMA_MODEL_METADATA } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { tenantModelsFromMetadata } from '@libs/prisma/discover-tenant-models';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { getTenantContext } from '@libs/prisma/tenant-context';
import { assertTenantScopedQuery } from '@libs/prisma/tenant-guard';
import { type ExecutionContext, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import request from 'supertest';
import { OAuthAuthorizeDecisionDto } from '../dto/authorize-decision.dto';
import { OAuthAuthorizeRequestDto } from '../dto/authorize-request.dto';
import { OAuthAuthorizeService } from './oauth-authorize.service';
import type {
  OAuthClientRecord,
  OAuthClientService,
} from './oauth-client.service';
import type { OAuthRefreshTokenService } from './oauth-refresh-token.service';

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  isSelfHostedDeployment: vi.fn(() => false),
}));

const clientId = 'oauth_client_123';
const redirectUri = 'https://claude.ai/oauth/callback';
const resource = 'https://mcp.genfeed.ai/mcp';
const verifier = 'mcp-oauth-verifier-mcp-oauth-verifier-mcp-oauth-verifier';
const challenge = buildCodeChallenge(verifier);

function makeUser(): User {
  return {
    brandId: 'brand-1',
    emailAddresses: [{ emailAddress: 'founder@example.com' }],
    firstName: 'Genfeed',
    lastName: 'Founder',
    id: 'auth-user',
    organizationId: 'org-1',
    userId: 'user-1',
  };
}

function makeOrganization(
  id: string,
  isDeleted = false,
  isActive = true,
  isMemberDeleted = false,
  userId = 'user-1',
  roleKey = 'user',
) {
  return {
    id,
    isDeleted,
    members: [
      { isActive, isDeleted: isMemberDeleted, role: { key: roleKey }, userId },
    ],
  };
}

const membershipSelect = {
  select: { role: { select: { key: true } } },
  where: { userId: 'user-1', isActive: true, isDeleted: false },
};

function buildHarness() {
  const records = new Map<string, Record<string, unknown>>();
  const membershipContexts: Array<string | undefined> = [];
  const mintedKeyIds = new Set<string>();
  const apiKeysService = {
    createWithKey: vi.fn(async () => {
      const id = `key-${mintedKeyIds.size + 1}`;
      mintedKeyIds.add(id);
      return {
        apiKey: {
          expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
          id,
        },
        plainKey: 'gf_live_oauth',
      };
    }),
    invalidateRotationCaches: vi.fn().mockResolvedValue(undefined),
  } as unknown as ApiKeysService;
  const logger = createMockLogger();
  const client: OAuthClientRecord = {
    clientId,
    clientName: 'Claude',
    createdAt: new Date(),
    grantTypes: ['authorization_code'],
    redirectUris: [redirectUri],
    responseTypes: ['code'],
    tokenEndpointAuthMethod: 'none',
  };
  const clientService = {
    requireClient: vi.fn().mockResolvedValue(client),
  } as unknown as OAuthClientService;
  const configService = asConfigService({
    get: vi.fn((key: string) => {
      if (key === 'GENFEEDAI_API_PUBLIC_URL') return 'https://api.genfeed.ai';
      if (key === 'GENFEEDAI_APP_URL') return 'https://app.genfeed.ai';
      if (key === 'GENFEEDAI_MCP_PUBLIC_URL') return resource;
      return undefined;
    }),
  });
  const organizations = [makeOrganization('org-1')];
  const users = [
    {
      banned: false,
      email: 'founder@genfeed.ai',
      emailVerified: true,
      id: 'user-1',
      isDeleted: false,
      platformRole: 'SUPERADMIN',
    },
  ];
  const brands = [
    { id: 'brand-1', organizationId: 'org-1' },
    { id: 'brand-2', organizationId: 'org-2' },
  ];
  // A transaction that keeps what its callback wrote, or puts every code and
  // minted key back as they were when the callback throws.
  const runTransaction = async <R>(
    run: (transaction: PrismaService) => Promise<R>,
  ): Promise<R> => {
    const savedCodes = new Map(
      Array.from(records, ([key, row]) => [key, { ...row }]),
    );
    const savedKeys = new Set(mintedKeyIds);
    try {
      return await run(prisma);
    } catch (error) {
      for (const [key, row] of records) {
        const before = savedCodes.get(key);
        if (before) Object.assign(row, before);
        else records.delete(key);
      }
      for (const id of Array.from(mintedKeyIds)) {
        if (!savedKeys.has(id)) mintedKeyIds.delete(id);
      }
      throw error;
    }
  };
  const prisma = asPrismaService({
    $transaction: vi.fn(runTransaction),
    brand: {
      findFirst: vi.fn(
        async ({
          where,
        }: {
          where: { id: string; isDeleted: false; organizationId: string };
        }) =>
          brands.find(
            (brand) =>
              brand.id === where.id &&
              brand.organizationId === where.organizationId,
          ) ?? null,
      ),
    },
    organization: {
      findMany: vi.fn().mockImplementation(async (args: unknown) => {
        membershipContexts.push(getTenantContext()?.organizationId);
        assertTenantScopedQuery({
          args,
          isCloud: true,
          model: 'Organization',
          operation: 'findMany',
          tenantModelNames: new Set(
            tenantModelsFromMetadata(PRISMA_MODEL_METADATA).map(
              ({ model }) => model,
            ),
          ),
        });
        expect(args).toEqual({
          orderBy: { createdAt: 'asc' },
          select: { id: true, members: membershipSelect },
          where: {
            isDeleted: false,
            members: {
              some: { userId: 'user-1', isActive: true, isDeleted: false },
            },
          },
        });
        return organizations.filter(
          (organization) =>
            !organization.isDeleted &&
            organization.members.some(
              (member) =>
                member.userId === 'user-1' &&
                member.isActive &&
                !member.isDeleted,
            ),
        );
      }),
    },
    user: {
      findFirst: vi.fn(
        async ({
          where,
        }: {
          where: {
            banned: boolean;
            email?: { endsWith: string; mode: 'insensitive' };
            emailVerified?: boolean;
            id: string;
            isDeleted: boolean;
            platformRole: string;
          };
        }) =>
          users.find(
            (candidate) =>
              candidate.id === where.id &&
              candidate.banned === where.banned &&
              candidate.platformRole === where.platformRole &&
              (where.emailVerified === undefined ||
                candidate.emailVerified === where.emailVerified) &&
              candidate.isDeleted === where.isDeleted &&
              (where.email === undefined ||
                candidate.email
                  .toLowerCase()
                  .endsWith(where.email.endsWith.toLowerCase())),
          ) ?? null,
      ),
    },
    mcpOAuthAuthCode: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const record = { ...data, id: 'code-1', usedAt: null };
        records.set(String(data.codeHash), record);
        return record;
      }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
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
          where: {
            clientId: string;
            id: string;
            organizationId: string;
            usedAt: null;
            userId: string;
          };
        }) => {
          const record = Array.from(records.values()).find(
            (candidate) =>
              candidate.clientId === where.clientId &&
              candidate.id === where.id &&
              candidate.organizationId === where.organizationId &&
              candidate.userId === where.userId &&
              candidate.usedAt === where.usedAt,
          );
          if (!record) return { count: 0 };
          Object.assign(record, data);
          return { count: 1 };
        },
      ),
    },
  });

  const revokedGrants: unknown[] = [];
  const refreshTokenService = {
    revokeGrant: vi.fn(async (grant: unknown) => {
      revokedGrants.push(grant);
    }),
    issue: vi
      .fn()
      .mockResolvedValue({ id: 'refresh-1', refreshToken: 'refresh-plain' }),
  } as unknown as OAuthRefreshTokenService;

  return {
    apiKeysService,
    logger,
    membershipContexts,
    mintedKeyIds,
    organizations,
    prisma,
    refreshTokenService,
    revokedGrants,
    users,
    service: new OAuthAuthorizeService(
      apiKeysService,
      clientService,
      configService,
      prisma,
      refreshTokenService,
      logger,
    ),
  };
}

function decision(
  overrides: Partial<OAuthAuthorizeDecisionDto> = {},
): OAuthAuthorizeDecisionDto {
  return {
    approved: true,
    client_id: clientId,
    code_challenge: challenge,
    code_challenge_method: 'S256' as const,
    redirect_uri: redirectUri,
    resource,
    scope: 'videos:read admin',
    state: 'oauth-state-1234567890',
    ...overrides,
  };
}

describe('OAuthAuthorizeService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([true, false])(
    'returns the exact OAuth issuer on an authorization decision (approved=%s)',
    async (approved) => {
      const { service } = buildHarness();
      const result = await service.decideAuthorization(
        makeUser(),
        decision({ approved }),
      );
      expect(new URL(result.redirectUrl).searchParams.get('iss')).toBe(
        'https://api.genfeed.ai',
      );
    },
  );

  it('requires an explicit choice for multiple live memberships before creating a grant', async () => {
    const { organizations, prisma, service } = buildHarness();
    organizations.push(makeOrganization('org-2'));
    await expect(
      service.decideAuthorization(makeUser(), decision()),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'invalid_request' }),
    });
    expect(prisma.mcpOAuthAuthCode.create).not.toHaveBeenCalled();
  });

  it('binds the code, access key and refresh session only to the chosen organization', async () => {
    const {
      apiKeysService,
      organizations,
      prisma,
      refreshTokenService,
      service,
    } = buildHarness();
    organizations.push(makeOrganization('org-2'));
    const authorization = await service.decideAuthorization(
      makeUser(),
      decision({ organizationId: 'org-2' }),
    );
    expect(prisma.organization.findMany).toHaveBeenCalledWith({
      orderBy: { createdAt: 'asc' },
      select: { id: true, members: membershipSelect },
      where: {
        isDeleted: false,
        members: {
          some: { userId: 'user-1', isActive: true, isDeleted: false },
        },
      },
    });
    expect(prisma.mcpOAuthAuthCode.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organizationId: 'org-2',
        userId: 'user-1',
      }),
    });
    await service.exchangeToken({
      client_id: clientId,
      code: new URL(authorization.redirectUrl).searchParams.get(
        'code',
      ) as string,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
      resource,
    });
    expect(apiKeysService.createWithKey).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-2', userId: 'user-1' }),
      'mcp',
      expect.anything(),
    );
    expect(refreshTokenService.issue).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-2', userId: 'user-1' }),
      expect.anything(),
    );
  });

  it('limits the session key to the brand picked at consent', async () => {
    const { apiKeysService, prisma, service } = buildHarness();
    const authorization = await service.decideAuthorization(
      makeUser(),
      decision({ brandId: 'brand-1', scope: 'brands:read brand-kit:write' }),
    );
    expect(prisma.mcpOAuthAuthCode.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ defaultBrandId: 'brand-1' }),
    });
    await service.exchangeToken({
      client_id: clientId,
      code: new URL(authorization.redirectUrl).searchParams.get(
        'code',
      ) as string,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
      resource,
    });
    const [[keyInput]] = vi.mocked(apiKeysService.createWithKey).mock.calls;
    expect(keyInput).toMatchObject({
      allowedBrandIds: ['brand-1'],
      defaultBrandId: 'brand-1',
    });
    expect(keyInput.scopes).toEqual(['brands:read', 'brand-kit:write']);
  });

  describe('organization and brand settings scopes', () => {
    async function grantedScopes(
      roleKey: string,
      overrides: Partial<OAuthAuthorizeDecisionDto>,
    ): Promise<string[]> {
      const harness = buildHarness();
      harness.organizations.splice(
        0,
        1,
        makeOrganization('org-1', false, true, false, 'user-1', roleKey),
      );
      await harness.service.decideAuthorization(
        makeUser(),
        decision({ organizationId: 'org-1', ...overrides }),
      );
      const [[{ data }]] = vi.mocked(harness.prisma.mcpOAuthAuthCode.create)
        .mock.calls as unknown as [[{ data: { scopes: string[] } }]];
      return data.scopes;
    }

    const settingsScopes = [
      'organization-settings:write',
      'brand-settings:write',
    ];

    it.each(['owner', 'admin'])(
      'come with a standard grant for an organization %s',
      async (roleKey) => {
        expect(await grantedScopes(roleKey, { scope: undefined })).toEqual(
          expect.arrayContaining(settingsScopes),
        );
        expect(
          await grantedScopes(roleKey, {
            scope: 'brands:read organization-settings:write',
          }),
        ).toEqual(['brands:read', 'organization-settings:write']);
      },
    );

    it.each(['user', 'creator', 'analytics', 'support'])(
      'are left out of a grant for an organization %s, which keeps the rest',
      async (roleKey) => {
        const scopes = await grantedScopes(roleKey, {
          scope: 'brands:read organization-settings:write brand-settings:write',
        });
        expect(scopes).toEqual(['brands:read']);
        expect(await grantedScopes(roleKey, { scope: undefined })).not.toEqual(
          expect.arrayContaining(settingsScopes),
        );
      },
    );

    it('refuse a member who asks for nothing but a settings scope', async () => {
      await expect(
        grantedScopes('user', { scope: 'organization-settings:write' }),
      ).rejects.toMatchObject({
        response: { error: 'access_denied' },
      });
    });

    it('are never minted on the Claude connector or the admin endpoint', async () => {
      const requested =
        'brands:read organization-settings:write brand-settings:write';
      expect(
        await grantedScopes('owner', {
          resource: `${resource}/claude`,
          scope: requested,
        }),
      ).toEqual(['brands:read']);
      expect(
        await grantedScopes('owner', {
          resource: `${resource}/admin`,
          scope: requested,
        }),
      ).not.toEqual(expect.arrayContaining(settingsScopes));
    });

    it('follow the organization an all-organizations connection can reach', async () => {
      const harness = buildHarness();
      harness.organizations.splice(
        0,
        2,
        makeOrganization('org-1', false, true, false, 'user-1', 'user'),
        makeOrganization('org-2', false, true, false, 'user-1', 'admin'),
      );
      await harness.service.decideAuthorization(
        makeUser(),
        decision({
          allowOrganizationSwitching: true,
          organizationId: 'org-1',
          scope: undefined,
        }),
      );
      const [[{ data }]] = vi.mocked(harness.prisma.mcpOAuthAuthCode.create)
        .mock.calls as unknown as [[{ data: { scopes: string[] } }]];
      expect(data.scopes).toEqual(expect.arrayContaining(settingsScopes));
    });
  });

  describe('Brand Kit editing', () => {
    async function grantedScopes(
      overrides: Partial<OAuthAuthorizeDecisionDto>,
    ): Promise<string[]> {
      const { prisma, service } = buildHarness();
      await service.decideAuthorization(
        makeUser(),
        decision({ organizationId: 'org-1', ...overrides }),
      );
      const [[{ data }]] = vi.mocked(prisma.mcpOAuthAuthCode.create).mock
        .calls as unknown as [[{ data: { scopes: string[] } }]];
      return data.scopes;
    }

    it('comes with a standard connection that asks for no scope', async () => {
      expect(await grantedScopes({ scope: undefined })).toContain(
        'brand-kit:write',
      );
    });

    it('comes with one brand, every brand and every organization alike', async () => {
      const requested = 'brands:read brand-kit:write';
      expect(await grantedScopes({ scope: requested })).toEqual([
        'brands:read',
        'brand-kit:write',
      ]);
      expect(
        await grantedScopes({ brandId: 'brand-1', scope: requested }),
      ).toEqual(['brands:read', 'brand-kit:write']);
    });

    it('is left out when the client asks for read scopes only', async () => {
      expect(await grantedScopes({ scope: 'brands:read' })).toEqual([
        'brands:read',
      ]);
    });

    it('is never minted on the Claude connector', async () => {
      const scopes = await grantedScopes({
        resource: `${resource}/claude`,
        scope: 'brands:read brand-kit:write',
      });
      expect(scopes).toEqual(['brands:read']);
    });

    it('is no longer a consent choice the request can make', async () => {
      const { service } = buildHarness();
      const authorization = await service.decideAuthorization(
        makeUser(),
        decision({
          allowBrandKitEdits: true,
          scope: 'brands:read',
        } as Partial<OAuthAuthorizeDecisionDto>),
      );
      const grant = await service.exchangeToken({
        client_id: clientId,
        code: new URL(authorization.redirectUrl).searchParams.get(
          'code',
        ) as string,
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        resource,
      });
      expect(grant.scope).toBe('brands:read');
    });
  });

  describe('a client registered before workflow permissions existed', () => {
    const oldRequest = API_KEY_SCOPE_PRESETS.mcp.join(' ');

    async function reconnect(scope: string | undefined): Promise<string[]> {
      const { service } = buildHarness();
      const authorization = await service.decideAuthorization(
        makeUser(),
        decision({ organizationId: 'org-1', scope }),
      );
      const grant = await service.exchangeToken({
        client_id: clientId,
        code: new URL(authorization.redirectUrl).searchParams.get(
          'code',
        ) as string,
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        resource,
      });
      return grant.scope.split(' ');
    }

    it('gets no workflow access when it repeats its old request', async () => {
      expect(await reconnect(oldRequest)).toEqual([
        ...API_KEY_SCOPE_PRESETS.mcp,
      ]);
    });

    it('can read posts and connected accounts with no write access', async () => {
      expect(await reconnect('posts:read credentials:read')).toEqual([
        'posts:read',
        'credentials:read',
      ]);
    });

    it('is not capped at registration when consent adds workflows', async () => {
      expect(
        await reconnect(`${oldRequest} workflows:read workflows:write`),
      ).toEqual(expect.arrayContaining(['workflows:read', 'workflows:write']));
    });
  });

  it('reaches every brand when no brand is picked at consent', async () => {
    const { apiKeysService, service } = buildHarness();
    const authorization = await service.decideAuthorization(
      makeUser(),
      decision(),
    );
    await service.exchangeToken({
      client_id: clientId,
      code: new URL(authorization.redirectUrl).searchParams.get(
        'code',
      ) as string,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
      resource,
    });
    const [[keyInput]] = vi.mocked(apiKeysService.createWithKey).mock.calls;
    expect(keyInput).not.toHaveProperty('allowedBrandIds');
    expect(keyInput.defaultBrandId).toBeUndefined();
  });

  it('rejects a brand limit combined with organization switching', async () => {
    const { organizations, service } = buildHarness();
    organizations.push(makeOrganization('org-2'));
    await expect(
      service.decideAuthorization(
        makeUser(),
        decision({ allowOrganizationSwitching: true, brandId: 'brand-1' }),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'invalid_request' }),
    });
  });

  it('leaves the key without a default brand when none is chosen', async () => {
    const { prisma, service } = buildHarness();
    await service.decideAuthorization(makeUser(), decision());
    expect(prisma.mcpOAuthAuthCode.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ defaultBrandId: null }),
    });
    expect(prisma.brand.findFirst).not.toHaveBeenCalled();
  });

  it('rejects a brand outside the selected organization', async () => {
    const { prisma, service } = buildHarness();
    await expect(
      service.decideAuthorization(
        makeUser(),
        decision({ brandId: 'foreign-brand' }),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'invalid_request' }),
    });
    expect(prisma.mcpOAuthAuthCode.create).not.toHaveBeenCalled();
  });

  it.each([
    'foreign-org',
    'deleted-membership',
    'inactive-membership',
    'deleted-org',
  ])(
    'rejects %s rather than falling back to the active organization',
    async (organizationId) => {
      const { organizations, prisma, service } = buildHarness();
      organizations.push(
        makeOrganization(
          organizationId,
          organizationId === 'deleted-org',
          organizationId !== 'inactive-membership',
          organizationId === 'deleted-membership',
          organizationId === 'foreign-org' ? 'another-user' : 'user-1',
        ),
      );
      await expect(
        service.decideAuthorization(makeUser(), decision({ organizationId })),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ error: 'invalid_request' }),
      });
      expect(prisma.mcpOAuthAuthCode.create).not.toHaveBeenCalled();
    },
  );

  it('approves the sole live organization even when the default identity is stale', async () => {
    const { organizations, prisma, service } = buildHarness();
    organizations.splice(0, organizations.length, makeOrganization('org-2'));
    await service.decideAuthorization(makeUser(), decision());
    expect(prisma.mcpOAuthAuthCode.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ organizationId: 'org-2' }),
    });
  });

  it('rejects approval when no live memberships remain', async () => {
    const { organizations, prisma, service } = buildHarness();
    organizations.splice(0);
    await expect(
      service.decideAuthorization(makeUser(), decision()),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'invalid_request' }),
    });
    expect(prisma.mcpOAuthAuthCode.create).not.toHaveBeenCalled();
  });

  it('can deny access without selecting or discovering an organization', async () => {
    const { organizations, prisma, service } = buildHarness();
    organizations.push(makeOrganization('org-2'));
    await expect(
      service.decideAuthorization(makeUser(), decision({ approved: false })),
    ).resolves.toMatchObject({
      redirectUrl: expect.stringContaining('access_denied'),
    });
    expect(prisma.organization.findMany).not.toHaveBeenCalled();
    expect(prisma.mcpOAuthAuthCode.create).not.toHaveBeenCalled();
  });

  it('builds a consent redirect only after validating client and resource', async () => {
    const { service } = buildHarness();

    const target = await service.buildAuthorizeRedirect({
      client_id: clientId,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      redirect_uri: redirectUri,
      resource,
      response_type: 'code',
      state: 'oauth-state-1234567890',
    });

    expect(target).toContain('https://app.genfeed.ai/oauth/consent?');
    expect(target).toContain('client_name=Claude');
    expect(target).toContain(
      `resource=${encodeURIComponent('https://mcp.genfeed.ai/mcp')}`,
    );
  });

  it('ends the session of a used code that is presented again by its own client', async () => {
    const { revokedGrants, service } = buildHarness();
    const authorization = await service.decideAuthorization(
      makeUser(),
      decision(),
    );
    const exchange = {
      client_id: clientId,
      code: new URL(authorization.redirectUrl).searchParams.get(
        'code',
      ) as string,
      code_verifier: verifier,
      grant_type: 'authorization_code' as const,
      redirect_uri: redirectUri,
      resource,
    };
    await service.exchangeToken(exchange);

    await expect(
      service.exchangeToken({ ...exchange, code_verifier: 'x'.repeat(64) }),
    ).rejects.toThrow();
    expect(revokedGrants).toEqual([]);

    await expect(service.exchangeToken(exchange)).rejects.toThrow();
    expect(revokedGrants).toEqual([
      {
        clientId,
        grantId: 'code-1',
        organizationId: 'org-1',
        userId: 'user-1',
      },
    ]);
  });

  it('clamps scopes, creates a single-use code, and mints a resource-bound key', async () => {
    const { apiKeysService, service } = buildHarness();
    const authorization = await service.decideAuthorization(
      makeUser(),
      decision(),
    );
    const code = new URL(authorization.redirectUrl).searchParams.get('code');
    expect(code).toBeTruthy();

    const token = await service.exchangeToken({
      client_id: clientId,
      code: code as string,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
      resource,
    });

    expect(token).toMatchObject({
      access_token: 'gf_live_oauth',
      scope: 'videos:read',
      token_type: 'Bearer',
    });
    expect(apiKeysService.createWithKey).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: {
          clientName: 'Claude',
          grantId: 'code-1',
          kind: 'mcp-oauth-session',
          mcpAccessMode: 'standard',
          resource,
        },
        organizationId: 'org-1',
        scopes: ['videos:read'],
        userId: 'user-1',
      }),
      'mcp',
      expect.anything(),
    );

    await expect(
      service.exchangeToken({
        client_id: clientId,
        code: code as string,
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        resource,
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'invalid_grant' }),
    });
  });

  describe('exchange failures after the code is claimed', () => {
    async function authorizedExchange(
      harness: ReturnType<typeof buildHarness>,
    ) {
      const authorization = await harness.service.decideAuthorization(
        makeUser(),
        decision(),
      );
      const code = new URL(authorization.redirectUrl).searchParams.get('code');
      return {
        client_id: clientId,
        code: code as string,
        code_verifier: verifier,
        grant_type: 'authorization_code' as const,
        redirect_uri: redirectUri,
        resource,
      };
    }

    it('keeps the code usable and mints no key when the refresh token cannot be issued', async () => {
      const harness = buildHarness();
      const exchange = await authorizedExchange(harness);
      vi.mocked(harness.refreshTokenService.issue).mockRejectedValueOnce(
        new Error('database blip'),
      );

      await expect(harness.service.exchangeToken(exchange)).rejects.toThrow(
        'database blip',
      );
      expect(harness.mintedKeyIds.size).toBe(0);

      await expect(
        harness.service.exchangeToken(exchange),
      ).resolves.toMatchObject({
        access_token: 'gf_live_oauth',
        refresh_token: 'refresh-plain',
      });
      expect(harness.mintedKeyIds.size).toBe(1);
    });

    it('keeps the code usable when the key cannot be created', async () => {
      const harness = buildHarness();
      const exchange = await authorizedExchange(harness);
      vi.mocked(harness.apiKeysService.createWithKey).mockRejectedValueOnce(
        new Error('database blip'),
      );

      await expect(harness.service.exchangeToken(exchange)).rejects.toThrow(
        'database blip',
      );
      await expect(
        harness.service.exchangeToken(exchange),
      ).resolves.toMatchObject({ token_type: 'Bearer' });
    });

    it('still answers with the tokens when the cache cannot be invalidated after commit', async () => {
      const harness = buildHarness();
      const exchange = await authorizedExchange(harness);
      vi.mocked(
        harness.apiKeysService.invalidateRotationCaches,
      ).mockRejectedValueOnce(new Error('redis down'));

      await expect(
        harness.service.exchangeToken(exchange),
      ).resolves.toMatchObject({ refresh_token: 'refresh-plain' });
      expect(harness.logger.error).toHaveBeenCalled();
      await expect(
        harness.service.exchangeToken(exchange),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ error: 'invalid_grant' }),
      });
    });
  });

  it('binds a ?profile= endpoint URL sent as resource to the canonical MCP resource', async () => {
    const { apiKeysService, prisma, service } = buildHarness();
    const profiled = `${resource}?profile=full`;
    const authorization = await service.decideAuthorization(
      makeUser(),
      decision({ resource: profiled }),
    );
    const code = new URL(authorization.redirectUrl).searchParams.get('code');

    expect(prisma.mcpOAuthAuthCode.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ resource }),
    });
    await expect(
      service.exchangeToken({
        client_id: clientId,
        code: code as string,
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        resource: profiled,
      }),
    ).resolves.toMatchObject({ token_type: 'Bearer' });
    expect(apiKeysService.createWithKey).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ resource }),
      }),
      'mcp',
      expect.anything(),
    );
  });

  it('still rejects a resource with any other query', async () => {
    const { service } = buildHarness();

    await expect(
      service.decideAuthorization(
        makeUser(),
        decision({ resource: `${resource}?profile=full&tenant=other` }),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'invalid_target' }),
    });
  });

  it('rejects a PKCE or resource binding mismatch without minting a key', async () => {
    const { apiKeysService, service } = buildHarness();
    const authorization = await service.decideAuthorization(
      makeUser(),
      decision(),
    );
    const code = new URL(authorization.redirectUrl).searchParams.get('code');

    await expect(
      service.exchangeToken({
        client_id: clientId,
        code: code as string,
        code_verifier:
          'wrong-verifier-wrong-verifier-wrong-verifier-wrong-verifier',
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        resource,
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'invalid_grant' }),
    });
    expect(apiKeysService.createWithKey).not.toHaveBeenCalled();

    await expect(
      service.exchangeToken({
        client_id: clientId,
        code: code as string,
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        resource: 'https://attacker.example/mcp',
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'invalid_target' }),
    });
  });

  it('rejects expired codes and redirect binding mismatches', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-23T12:00:00.000Z'));
    const { apiKeysService, service } = buildHarness();
    const authorization = await service.decideAuthorization(
      makeUser(),
      decision(),
    );
    const code = new URL(authorization.redirectUrl).searchParams.get('code');

    await expect(
      service.exchangeToken({
        client_id: clientId,
        code: code as string,
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: 'https://claude.ai/oauth/other',
        resource,
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'invalid_grant' }),
    });

    vi.setSystemTime(new Date('2026-07-23T12:01:01.000Z'));
    await expect(
      service.exchangeToken({
        client_id: clientId,
        code: code as string,
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        resource,
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'invalid_grant' }),
    });
    expect(apiKeysService.createWithKey).not.toHaveBeenCalled();
  });

  it('rejects a request containing no supported scopes', async () => {
    const { service } = buildHarness();

    await expect(
      service.decideAuthorization(
        makeUser(),
        decision({ scope: 'admin managed-inference:execute' }),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ error: 'invalid_scope' }),
    });
  });

  it('returns access_denied without persisting a code', async () => {
    const { prisma, service } = buildHarness();
    const result = await service.decideAuthorization(
      makeUser(),
      decision({ approved: false }),
    );

    expect(result.redirectUrl).toContain('error=access_denied');
    expect(prisma.mcpOAuthAuthCode.create).not.toHaveBeenCalled();
  });

  describe('optional state (#4553)', () => {
    it('completes consent without state and redirects with no state param', async () => {
      const { prisma, service } = buildHarness();

      const consentTarget = await service.buildAuthorizeRedirect({
        client_id: clientId,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        redirect_uri: redirectUri,
        resource,
        response_type: 'code',
      });
      expect(new URL(consentTarget).searchParams.has('state')).toBe(false);

      const authorization = await service.decideAuthorization(
        makeUser(),
        decision({ state: undefined }),
      );
      const redirect = new URL(authorization.redirectUrl);
      expect(redirect.searchParams.get('code')).toBeTruthy();
      expect(redirect.searchParams.has('state')).toBe(false);
      expect(authorization.redirectUrl).not.toContain('undefined');
      expect(prisma.mcpOAuthAuthCode.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ stateHash: null }),
      });

      const token = await service.exchangeToken({
        client_id: clientId,
        code: redirect.searchParams.get('code') as string,
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: redirectUri,
        resource,
      });
      expect(token.access_token).toBe('gf_live_oauth');
    });

    it('treats an empty state as absent', async () => {
      const { service } = buildHarness();
      const authorization = await service.decideAuthorization(
        makeUser(),
        decision({ state: '' }),
      );

      expect(new URL(authorization.redirectUrl).searchParams.has('state')).toBe(
        false,
      );
    });

    it('echoes a supplied state unchanged on both the code and the denial redirect', async () => {
      const { prisma, service } = buildHarness();
      const state = 'short:state/with?reserved=chars&and spaces';

      const approved = await service.decideAuthorization(
        makeUser(),
        decision({ state }),
      );
      const approvedRedirect = new URL(approved.redirectUrl);
      expect(approvedRedirect.searchParams.get('state')).toBe(state);
      expect(approvedRedirect.searchParams.get('code')).toBeTruthy();
      expect(prisma.mcpOAuthAuthCode.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ stateHash: expect.any(String) }),
      });

      const denied = await service.decideAuthorization(
        makeUser(),
        decision({ approved: false, state }),
      );
      const deniedRedirect = new URL(denied.redirectUrl);
      expect(deniedRedirect.searchParams.get('error')).toBe('access_denied');
      expect(deniedRedirect.searchParams.get('state')).toBe(state);
    });
  });

  describe('request validation (#4553)', () => {
    function authorizeQuery(overrides: Record<string, unknown> = {}) {
      return {
        client_id: clientId,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        redirect_uri: redirectUri,
        resource,
        response_type: 'code',
        ...overrides,
      };
    }

    it('accepts an authorize request that omits state', async () => {
      const dto = plainToInstance(OAuthAuthorizeRequestDto, authorizeQuery());
      await expect(validate(dto)).resolves.toEqual([]);
    });

    it('accepts a short state (no RFC 6749 length floor)', async () => {
      const dto = plainToInstance(
        OAuthAuthorizeRequestDto,
        authorizeQuery({ state: 'xyz' }),
      );
      await expect(validate(dto)).resolves.toEqual([]);
    });

    it('accepts the 689-character state that ChatGPT sends', async () => {
      const dto = plainToInstance(
        OAuthAuthorizeRequestDto,
        authorizeQuery({ state: 's'.repeat(689) }),
      );
      await expect(validate(dto)).resolves.toEqual([]);
    });

    it('caps state at 2048 characters', async () => {
      const dto = plainToInstance(
        OAuthAuthorizeRequestDto,
        authorizeQuery({ state: 's'.repeat(2049) }),
      );
      const errors = await validate(dto);
      expect(errors.map((error) => error.property)).toEqual(['state']);
    });

    it.each(['plain', 'sha256', ''])(
      'still rejects code_challenge_method=%j',
      async (method) => {
        const dto = plainToInstance(
          OAuthAuthorizeRequestDto,
          authorizeQuery({ code_challenge_method: method }),
        );
        const errors = await validate(dto);
        expect(errors.map((error) => error.property)).toEqual([
          'code_challenge_method',
        ]);
      },
    );

    it('still requires a code_challenge alongside S256', async () => {
      const dto = plainToInstance(
        OAuthAuthorizeRequestDto,
        authorizeQuery({ code_challenge: undefined }),
      );
      const errors = await validate(dto);
      expect(errors.map((error) => error.property)).toEqual(['code_challenge']);
    });

    it('accepts a decision that omits state and still requires S256', async () => {
      const withoutState = plainToInstance(OAuthAuthorizeDecisionDto, {
        ...authorizeQuery({ response_type: undefined }),
        approved: true,
      });
      await expect(validate(withoutState)).resolves.toEqual([]);

      const plainMethod = plainToInstance(OAuthAuthorizeDecisionDto, {
        ...authorizeQuery({
          code_challenge_method: 'plain',
          response_type: undefined,
        }),
        approved: true,
      });
      const errors = await validate(plainMethod);
      expect(errors.map((error) => error.property)).toEqual([
        'code_challenge_method',
      ]);
    });
  });
});
describe('Admin endpoint grant', () => {
  const adminResource = `${resource}/admin`;

  async function mintScopes(
    harness: ReturnType<typeof buildHarness>,
    overrides: Partial<OAuthAuthorizeDecisionDto> = {},
    grantResource = resource,
  ) {
    const authorization = await harness.service.decideAuthorization(
      makeUser(),
      decision({ resource: grantResource, ...overrides }),
    );
    await harness.service.exchangeToken({
      client_id: clientId,
      code: new URL(authorization.redirectUrl).searchParams.get(
        'code',
      ) as string,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
      resource: grantResource,
    });
    const [call] = vi.mocked(harness.apiKeysService.createWithKey).mock.calls;
    return call[0];
  }

  function ownerHarness(roleKey: string) {
    const harness = buildHarness();
    harness.organizations.splice(
      0,
      1,
      makeOrganization('org-1', false, true, false, 'user-1', roleKey),
    );
    return harness;
  }

  it.each(['owner', 'admin'])(
    'never adds the admin scope to a full /mcp grant for an org %s',
    async (roleKey) => {
      const key = await mintScopes(ownerHarness(roleKey), {
        scope: undefined,
      });
      expect(key.scopes).toEqual([
        ...API_KEY_SCOPE_PRESETS.mcp,
        'brand-kit:write',
        'organization-settings:write',
        'brand-settings:write',
        'ads:read',
        'posts:read',
        'credentials:read',
        ...MCP_MODULE_SCOPES,
      ]);
      expect(key.metadata).toMatchObject({ mcpAccessMode: 'standard' });
    },
  );

  it('never grants admin on the Claude connector resource', async () => {
    const claudeResource = `${resource}/claude`;
    const key = await mintScopes(
      ownerHarness('owner'),
      { scope: undefined },
      claudeResource,
    );
    expect(key.scopes).not.toContain('admin');
  });

  it.each(['owner', 'admin'])(
    'issues the admin scope on the admin endpoint to an @genfeed.ai org %s',
    async (roleKey) => {
      const key = await mintScopes(
        ownerHarness(roleKey),
        { scope: undefined },
        adminResource,
      );
      expect(key.scopes).toEqual([...API_KEY_SCOPE_PRESETS.mcp, 'admin']);
      expect(key.metadata).toMatchObject({
        mcpAccessMode: 'admin',
        resource: adminResource,
      });
    },
  );

  it('issues admin on the admin endpoint even when the client asks for fewer scopes', async () => {
    const key = await mintScopes(
      ownerHarness('owner'),
      { scope: 'videos:read' },
      adminResource,
    );
    expect(key.scopes).toEqual(['videos:read', 'admin']);
  });

  it('matches the staff domain case-insensitively', async () => {
    const harness = ownerHarness('owner');
    harness.users[0].email = 'Founder@GenFeed.AI';
    const key = await mintScopes(harness, { scope: undefined }, adminResource);
    expect(key.scopes).toContain('admin');
  });

  it.each(['creator', 'analytics', 'user', 'support'])(
    'refuses the admin endpoint to an @genfeed.ai org %s',
    async (roleKey) => {
      await expect(
        mintScopes(ownerHarness(roleKey), { scope: undefined }, adminResource),
      ).rejects.toMatchObject({
        response: { error: 'access_denied' },
      });
    },
  );

  it.each([
    ['another domain', { email: 'founder@example.com' }],
    ['a lookalike domain', { email: 'founder@notgenfeed.ai' }],
    ['a subdomain', { email: 'founder@mail.genfeed.ai' }],
    ['an unverified email', { emailVerified: false }],
    ['a banned account', { banned: true }],
    ['a deleted account', { isDeleted: true }],
    ['no platform role', { platformRole: 'USER' }],
  ])(
    'refuses the admin endpoint to an owner with %s',
    async (_label, patch) => {
      const harness = ownerHarness('owner');
      Object.assign(harness.users[0], patch);
      await expect(
        mintScopes(harness, { scope: undefined }, adminResource),
      ).rejects.toMatchObject({ response: { error: 'access_denied' } });
      expect(harness.apiKeysService.createWithKey).not.toHaveBeenCalled();
    },
  );

  it('issues the admin scope to a self-hosted superadmin without a staff email', async () => {
    vi.mocked(isSelfHostedDeployment).mockReturnValueOnce(true);
    const harness = ownerHarness('owner');
    harness.users[0].email = 'owner@example.com';
    harness.users[0].emailVerified = false;
    const key = await mintScopes(harness, { scope: undefined }, adminResource);
    expect(key.scopes).toContain('admin');
  });

  it('refuses a self-hosted account without the platform role', async () => {
    vi.mocked(isSelfHostedDeployment).mockReturnValueOnce(true);
    const harness = ownerHarness('owner');
    harness.users[0].platformRole = 'USER';
    await expect(
      mintScopes(harness, { scope: undefined }, adminResource),
    ).rejects.toMatchObject({ response: { error: 'access_denied' } });
  });

  it('derives admin from the chosen organization, not another one the user owns', async () => {
    const harness = ownerHarness('owner');
    harness.organizations.push(
      makeOrganization('org-2', false, true, false, 'user-1', 'user'),
    );
    await expect(
      mintScopes(
        harness,
        { organizationId: 'org-2', scope: undefined },
        adminResource,
      ),
    ).rejects.toMatchObject({ response: { error: 'access_denied' } });
  });

  it('refuses a connection limited to one brand on the admin endpoint', async () => {
    await expect(
      mintScopes(
        ownerHarness('owner'),
        { brandId: 'brand-1', scope: undefined },
        adminResource,
      ),
    ).rejects.toMatchObject({ response: { error: 'access_denied' } });
  });

  it('sends the consent screen the admin access mode', async () => {
    const redirect = await buildHarness().service.buildAuthorizeRedirect({
      client_id: clientId,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      redirect_uri: redirectUri,
      resource: adminResource,
      response_type: 'code',
    } as OAuthAuthorizeRequestDto);
    expect(new URL(redirect).searchParams.get('access_mode')).toBe('admin');
  });
});

describe('Claude resource grant', () => {
  it('binds the restricted resource and removes generation scopes before minting a key', async () => {
    const { apiKeysService, service } = buildHarness();
    const claudeResource = `${resource}/claude`;
    const authorization = await service.decideAuthorization(
      makeUser(),
      decision({
        resource: `${claudeResource}?profile=full`,
        scope: 'images:create videos:create prompts:create posts:draft',
      }),
    );
    const code = new URL(authorization.redirectUrl).searchParams.get('code');
    const token = await service.exchangeToken({
      client_id: clientId,
      code: code as string,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
      resource: claudeResource,
    });
    expect(token.scope).toBe('posts:draft');
    expect(apiKeysService.createWithKey).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          resource: claudeResource,
          mcpAccessMode: 'claude',
        }),
        scopes: ['posts:draft'],
      }),
      'mcp',
      expect.anything(),
    );
  });
});

describe('Organization switching grant', () => {
  async function approve(
    organizationCount: number,
    overrides: Partial<OAuthAuthorizeDecisionDto>,
    approvedResource = resource,
  ) {
    const { apiKeysService, organizations, prisma, service } = buildHarness();
    for (let index = 2; index <= organizationCount; index += 1) {
      organizations.push(makeOrganization(`org-${index}`));
    }
    const authorization = await service.decideAuthorization(
      makeUser(),
      decision({ organizationId: 'org-1', ...overrides }),
    );
    await service.exchangeToken({
      client_id: clientId,
      code: new URL(authorization.redirectUrl).searchParams.get(
        'code',
      ) as string,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
      resource: approvedResource,
    });
    return { apiKeysService, prisma };
  }

  it('records the choice on the code and the session key when the user opted in', async () => {
    const { apiKeysService, prisma } = await approve(2, {
      allowOrganizationSwitching: true,
    });

    expect(prisma.mcpOAuthAuthCode.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ canSwitchOrganizations: true }),
    });
    expect(apiKeysService.createWithKey).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ canSwitchOrganizations: true }),
      }),
      'mcp',
      expect.anything(),
    );
  });

  it('starts an all-organizations connection in the first organization without asking for one', async () => {
    const { prisma } = await approve(2, {
      allowOrganizationSwitching: true,
      organizationId: undefined,
    });

    expect(prisma.mcpOAuthAuthCode.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        canSwitchOrganizations: true,
        organizationId: 'org-1',
      }),
    });
  });

  it.each([
    ['is not asked for', 2, { allowOrganizationSwitching: false }],
    ['is omitted', 2, {}],
    ['has no second organization', 1, { allowOrganizationSwitching: true }],
  ])('keeps switching off when it %s', async (_name, count, overrides) => {
    const { apiKeysService, prisma } = await approve(count, overrides);

    expect(prisma.mcpOAuthAuthCode.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ canSwitchOrganizations: false }),
    });
    expect(apiKeysService.createWithKey).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.not.objectContaining({
          canSwitchOrganizations: expect.anything(),
        }),
      }),
      'mcp',
      expect.anything(),
    );
  });

  it('grants switching on the Claude connector and keeps its access mode', async () => {
    const claudeResource = `${resource}/claude`;
    const { apiKeysService, prisma } = await approve(
      2,
      { allowOrganizationSwitching: true, resource: claudeResource },
      claudeResource,
    );

    expect(prisma.mcpOAuthAuthCode.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ canSwitchOrganizations: true }),
    });
    expect(apiKeysService.createWithKey).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          canSwitchOrganizations: true,
          mcpAccessMode: 'claude',
        }),
      }),
      'mcp',
      expect.anything(),
    );
  });
});

describe('OAuth consent HTTP tenant context', () => {
  let app: INestApplication;
  let harness: ReturnType<typeof buildHarness>;

  beforeEach(async () => {
    harness = buildHarness();
    harness.organizations.push(makeOrganization('org-2'));
    const moduleRef = await Test.createTestingModule({
      controllers: [OAuthAuthorizeController],
      providers: [
        { provide: OAuthAuthorizeService, useValue: harness.service },
        { provide: ConfigService, useValue: { get: () => undefined } },
        {
          provide: LoggerService,
          useValue: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
        },
      ],
    })
      .overrideGuard(BetterAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          // Model the real strategy: it restores the default identity, regardless
          // of the choice carried in the request body/header.
          context.switchToHttp().getRequest().user = makeUser();
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('v1');
    app.useGlobalPipes(new ValidationPipe());
    app.useGlobalInterceptors(new TenantContextInterceptor());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('keeps the approved workspace through real DTO validation and the default request tenant', async () => {
    const result = await request(app.getHttpServer())
      .post('/v1/oauth/authorize/decision')
      .send(decision({ organizationId: 'org-2' }))
      .expect(201);
    expect(harness.membershipContexts).toEqual(['org-1']);
    expect(harness.prisma.mcpOAuthAuthCode.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ organizationId: 'org-2' }),
    });
    await harness.service.exchangeToken({
      client_id: clientId,
      code: new URL(result.body.redirectUrl).searchParams.get('code') as string,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
      resource,
    });
    expect(harness.apiKeysService.createWithKey).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-2' }),
      'mcp',
      expect.anything(),
    );
  });

  it('limits the code to the picked brand in the selected organization', async () => {
    await request(app.getHttpServer())
      .post('/v1/oauth/authorize/decision')
      .send(
        decision({
          brandId: 'brand-2',
          organizationId: 'org-2',
          scope: 'brands:read',
        }),
      )
      .expect(201);

    expect(harness.membershipContexts).toEqual(['org-1']);
    expect(harness.prisma.mcpOAuthAuthCode.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        defaultBrandId: 'brand-2',
        organizationId: 'org-2',
        scopes: ['brands:read'],
      }),
    });
  });

  it.each([undefined, 'foreign-org', ''])(
    'rejects an omitted, foreign or empty HTTP choice (%s)',
    async (organizationId) => {
      const result = await request(app.getHttpServer())
        .post('/v1/oauth/authorize/decision')
        .send(decision({ organizationId }))
        .expect(400);
      expect(result.body.error).toBe('invalid_request');
      expect(harness.prisma.mcpOAuthAuthCode.create).not.toHaveBeenCalled();
    },
  );
});
