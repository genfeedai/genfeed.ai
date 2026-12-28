/**
 * The calls behind the MCP `onboard_brand` tool, over HTTP (#9200): the real
 * global `CombinedAuthGuard` and `ApiKeyAuthGuard`, the real controller and
 * brand check, and the real answers handler. The executor is a direct call to
 * that handler; its workflow runner has specs of its own.
 */

import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { ApiKeyDocument } from '@api/collections/api-keys/schemas/api-key.schema';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { BrandDataMapper } from '@api/collections/brands/services/brand-data.mapper';
import { UsersService } from '@api/collections/users/services/users.service';
import { RequestContextMiddleware } from '@api/common/middleware/request-context.middleware';
import { ApiKeyAuthGuard } from '@api/helpers/guards/api-key/api-key.guard';
import { CombinedAuthGuard } from '@api/helpers/guards/combined-auth/combined-auth.guard';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { AgentScopeContextService } from '@api/index';
import { AgentLocalTurnService } from '@api/services/agent-orchestrator/agent-local-turn.service';
import { AgentToolsController } from '@api/services/agent-orchestrator/agent-tools.controller';
import { AgentUntrustedContentGateService } from '@api/services/agent-orchestrator/agent-untrusted-content-gate.service';
import { AgentOnboardingBrandSetupToolHandler } from '@api/services/agent-orchestrator/tools/agent-onboarding-brand-setup-tool-handler.service';
import {
  AgentToolExecutorService,
  type ToolExecutionContext,
} from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
} from '@api/shared/testing/in-memory-tables';
import { ActionOrigin, ApiKeyCategory, MemberRole } from '@genfeedai/contracts';
import {
  API_KEY_SCOPE_PRESETS,
  PARTNER_API_KEY_KIND,
  PARTNER_API_KEY_PERMISSION_LEVELS,
  resolveApiKeyPermissionScopes,
} from '@genfeedai/contracts/constants';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { type INestApplication, UnauthorizedException } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

vi.mock('@genfeedai/auth-client/server', () => ({
  isBetterAuthEnabled: () => false,
}));

const ORG = testId('org');
const OWNER = testId('owner');
const BRAND = testId('brand');
const OTHER_BRAND = testId('otherbrand');
const FOREIGN_BRAND = testId('foreignbrand');

type KeyFields = { metadata?: Record<string, unknown>; scopes: string[] };

const KEYS: Record<string, KeyFields> = {
  gf_test_limited: {
    metadata: { allowedBrandIds: [BRAND] },
    scopes: [...API_KEY_SCOPE_PRESETS.mcp],
  },
  gf_test_mcp: { scopes: [...API_KEY_SCOPE_PRESETS.mcp] },
  gf_test_partner: {
    metadata: { kind: PARTNER_API_KEY_KIND },
    scopes: resolveApiKeyPermissionScopes(PARTNER_API_KEY_PERMISSION_LEVELS),
  },
  gf_test_read: { scopes: [...API_KEY_SCOPE_PRESETS.read] },
};

/** The agent tool each `onboard_brand` action runs, with its parameters. */
const ONBOARD_BRAND_CALLS = [
  ['complete_onboarding', {}],
  ['create_brand_from_url', { url: 'https://example.com' }],
  ['save_onboarding_answers', { brandId: BRAND, offer: 'Oak chairs' }],
  ['scan_brand_url', { brandId: BRAND, url: 'https://example.com' }],
] as const;

describe('onboard_brand calls through POST /agent-tools/:name/execute', () => {
  let app: INestApplication;
  let tables: ReturnType<typeof createInMemoryTables>;
  /** Every tool the executor was asked to run. */
  let executed: { context: ToolExecutionContext; name: string }[];

  beforeEach(async () => {
    vi.stubEnv('GENFEED_CLOUD', '1');
    vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', undefined);
    executed = [];
    tables = createInMemoryTables({
      relations: {
        member: { role: { from: 'roleId', table: 'role', to: 'id' } },
      },
    });
    tables.insert('role', { id: 'role-owner', key: MemberRole.OWNER });
    tables.insert('member', {
      isActive: true,
      organizationId: ORG,
      roleId: 'role-owner',
      userId: OWNER,
    });
    for (const [id, organizationId] of [
      [BRAND, ORG],
      [OTHER_BRAND, ORG],
      [FOREIGN_BRAND, testId('foreignorg')],
    ]) {
      tables.insert('brand', { agentConfig: {}, id, organizationId });
    }
    const prisma = createInMemoryPrisma(tables) as never;
    const logger = createMockLogger();
    const brand = (id: string, organizationId: string) =>
      tables
        .table('brand')
        .find((row) => row.id === id && row.organizationId === organizationId);
    const answers = new AgentOnboardingBrandSetupToolHandler(
      logger,
      {
        findOne: async (where: { id: string; organizationId: string }) =>
          brand(where.id, where.organizationId) ?? null,
        updateAgentConfig: async (
          id: string,
          organizationId: string,
          agentConfig: unknown,
        ) => {
          const row = brand(id, organizationId);
          return row ? Object.assign(row, { agentConfig }) : null;
        },
      } as never,
      new BrandDataMapper(),
      { resolveSaveMode: () => 'onboarding' } as never,
    );
    const apiKeysService = {
      canSwitchOrganizations: () => false,
      checkRateLimit: async () => ({
        allowed: true,
        limit: 60,
        retryAfterSeconds: 0,
      }),
      findByKey: async (plainKey: string) =>
        KEYS[plainKey]
          ? ({
              allowedIps: [],
              category: ApiKeyCategory.GENFEEDAI,
              defaultBrandId: null,
              expiresAt: null,
              id: plainKey,
              isRevoked: false,
              key: 'hashed',
              metadata: KEYS[plainKey].metadata ?? null,
              organizationId: ORG,
              rateLimit: 60,
              scopes: KEYS[plainKey].scopes,
              userId: OWNER,
            } as unknown as ApiKeyDocument)
          : null,
      findRecordOutsideBrands: ApiKeysService.prototype.findRecordOutsideBrands,
      hasScope: ApiKeysService.prototype.hasScope,
      isActiveMember: async () => true,
      isIpAllowed: () => true,
      isMcpOAuthSession: () => false,
      prisma,
      readMcpAccessMode: () => 'standard',
      resolveActionOrigin: () => ActionOrigin.API,
      resolveAnyBrandId: ApiKeysService.prototype.resolveAnyBrandId,
      resolveEffectiveOrganizationId: async () => ORG,
      resolveLiveAllowedBrandIds:
        ApiKeysService.prototype.resolveLiveAllowedBrandIds,
      resolveValidDefaultBrandId: async () => undefined,
      updateLastUsed: async () => undefined,
    };

    const module = await Test.createTestingModule({
      controllers: [AgentToolsController],
      providers: [
        ApiKeyAuthGuard,
        { provide: ApiKeysService, useValue: apiKeysService },
        {
          provide: BetterAuthGuard,
          useValue: {
            canActivate: () => {
              throw new UnauthorizedException();
            },
          },
        },
        {
          provide: RequestContextMiddleware,
          useValue: { hydrate: async () => undefined },
        },
        { provide: LoggerService, useValue: logger },
        { provide: PrismaService, useValue: prisma },
        { provide: UsersService, useValue: {} },
        { provide: AgentLocalTurnService, useValue: {} },
        {
          provide: AgentUntrustedContentGateService,
          useValue: {
            evaluateToolResult: async ({ content }: { content: string }) => ({
              content,
              outcome: 'allowed',
            }),
          },
        },
        {
          provide: AgentScopeContextService,
          useValue: new AgentScopeContextService(
            prisma,
            logger,
            new BrandAccessService(prisma),
          ),
        },
        {
          provide: AgentToolExecutorService,
          useValue: {
            executeTool: async (
              name: string,
              parameters: Record<string, unknown>,
              context: ToolExecutionContext,
            ) => {
              executed.push({ context, name });
              return name === 'save_onboarding_answers'
                ? answers.execute(name, parameters, context)
                : { creditsUsed: 0, success: true };
            },
          },
        },
        { provide: APP_GUARD, useClass: CombinedAuthGuard },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  const call = (
    key: string,
    name: string,
    parameters: object,
    context?: object,
  ) =>
    request(app.getHttpServer())
      .post(`/agent-tools/${name}/execute`)
      .set('Authorization', `Bearer ${key}`)
      .send({ parameters, ...(context ? { context } : {}) });
  const agentConfig = (id: string) =>
    tables.table('brand').find((row) => row.id === id)?.agentConfig;

  it.each(ONBOARD_BRAND_CALLS)(
    'refuses %s to a partner key and to a read-only key',
    async (name, parameters) => {
      await call('gf_test_partner', name, parameters).expect(401);
      await call('gf_test_read', name, parameters).expect(403);

      expect(executed).toEqual([]);
      expect(agentConfig(BRAND)).toEqual({});
    },
  );

  it.each(ONBOARD_BRAND_CALLS)(
    'runs %s for a connector key as its owner in its organization',
    async (name, parameters) => {
      await call('gf_test_mcp', name, parameters).expect(201);

      expect(executed).toEqual([
        {
          context: expect.objectContaining({
            organizationId: ORG,
            userId: OWNER,
          }),
          name,
        },
      ]);
    },
  );

  it('saves the answers on the named brand and on no other', async () => {
    const response = await call('gf_test_mcp', 'save_onboarding_answers', {
      brandId: BRAND,
      offer: 'Oak chairs',
    });

    expect(response.body).toMatchObject({
      data: { answeredFields: ['offer'], brandId: BRAND },
      success: true,
    });
    expect(agentConfig(BRAND)).toMatchObject({
      strategy: { offers: ['Oak chairs'] },
    });
    expect(agentConfig(OTHER_BRAND)).toEqual({});
    expect(agentConfig(FOREIGN_BRAND)).toEqual({});
  });

  it.each([
    ['a brand of another organization', 'gf_test_mcp', FOREIGN_BRAND],
    ['a brand outside the list of the key', 'gf_test_limited', OTHER_BRAND],
  ])('changes nothing for %s', async (_case, key, brandId) => {
    const parameters = { brandId, offer: 'Oak chairs' };

    const responses = [
      await call(key, 'save_onboarding_answers', parameters),
      await call(key, 'save_onboarding_answers', parameters, { brandId }),
    ];

    for (const { status } of responses) {
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThan(500);
    }
    expect(agentConfig(brandId)).toEqual({});
  });

  it('refuses a body that names its own organization or user', async () => {
    await call(
      'gf_test_mcp',
      'save_onboarding_answers',
      { brandId: BRAND, offer: 'Oak chairs' },
      { organizationId: testId('foreignorg'), userId: testId('stranger') },
    ).expect(400);

    expect(executed).toEqual([]);
  });
});
