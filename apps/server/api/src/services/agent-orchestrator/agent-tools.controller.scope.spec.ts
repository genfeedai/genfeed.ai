import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { OnboardingCreditGrantsService } from '@api/collections/credits/services/onboarding-credit-grants.service';
import { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { TENANT_READ_POLICY } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { AgentScopeContextService } from '@api/index';
import { AgentLocalTurnService } from '@api/services/agent-orchestrator/agent-local-turn.service';
import { AgentToolsController } from '@api/services/agent-orchestrator/agent-tools.controller';
import { AgentUntrustedContentGateService } from '@api/services/agent-orchestrator/agent-untrusted-content-gate.service';
import { AgentPublishToolHandler } from '@api/services/agent-orchestrator/tools/agent-publish-tool-handler.service';
import { AgentScheduleApprovalService } from '@api/services/agent-orchestrator/tools/agent-schedule-approval.service';
import { AgentToolExecutorService } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ActionOrigin, ApiKeyScope } from '@genfeedai/contracts';
import { API_KEY_SCOPE_PRESETS } from '@genfeedai/contracts/constants';
import {
  GenerationEntryAttribution,
  GenerationEntryChannel,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import type { Prisma } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import httpRequest from 'supertest';

const request = {} as Request;

// A realistic MCP key: the guard baseline refuses write tools to scopeless keys.
const MCP_SCOPES = [...API_KEY_SCOPE_PRESETS.mcp];

const apiKeyUser = (scopes: string[]): User =>
  ({
    id: 'user-1',
    brandId: 'brand-1',
    isApiKey: true,
    organizationId: 'org-1',
    scopes,
    userId: 'user-1',
  }) as User;

describe('AgentToolsController publishing scopes', () => {
  const executor = { executeTool: vi.fn() };
  const scheduleApproval = { resolve: vi.fn() };
  const agentScopeContextService = { assertBrandAuthorized: vi.fn() };
  const localTurn = {
    assertOwner: vi.fn(),
    keep: vi.fn(),
    read: vi.fn(),
  };
  const controller = new AgentToolsController(
    executor as unknown as AgentToolExecutorService,
    {} as UsersService,
    createMockLogger(),
    {
      evaluateToolResult: vi.fn(async ({ content }) => ({
        content,
        outcome: 'allowed',
      })),
    } as unknown as AgentUntrustedContentGateService,
    agentScopeContextService as unknown as AgentScopeContextService,
    localTurn as unknown as AgentLocalTurnService,
    scheduleApproval as unknown as AgentScheduleApprovalService,
  );

  describe('asking whether a call schedules publishing', () => {
    it('answers for the key organization without running the tool', async () => {
      scheduleApproval.resolve.mockResolvedValueOnce({
        workflowFingerprint: 'graph-1',
      });

      await expect(
        controller.readScheduleApproval(
          'set_workflow_schedule',
          { parameters: { workflowId: 'wf-1', enabled: true } },
          apiKeyUser(MCP_SCOPES),
        ),
      ).resolves.toEqual({
        requiresApproval: true,
        workflowFingerprint: 'graph-1',
      });
      expect(scheduleApproval.resolve).toHaveBeenCalledWith(
        'set_workflow_schedule',
        { workflowId: 'wf-1', enabled: true },
        { organizationId: 'org-1' },
      );
      expect(executor.executeTool).not.toHaveBeenCalled();
    });

    it('refuses a tool that starts no schedule', async () => {
      await expect(
        controller.readScheduleApproval(
          'create_post',
          {},
          apiKeyUser(MCP_SCOPES),
        ),
      ).rejects.toThrow('starts no schedule');
    });
  });

  describe("a call made for a turn on the member's own CLI", () => {
    const card = { id: 'card-1', title: 'Image', type: 'ingredient_card' };

    beforeEach(() => {
      vi.clearAllMocks();
      localTurn.assertOwner.mockResolvedValue(undefined);
      executor.executeTool.mockResolvedValue({
        creditsUsed: 0,
        data: {},
        nextActions: [card],
        success: true,
      });
    });

    it('keeps the cards the executor returned for the thread and turn', async () => {
      await controller.execute(
        'get_posts',
        { context: { threadId: 'thread-1', turnId: 'turn-1' }, parameters: {} },
        apiKeyUser(MCP_SCOPES),
        request,
      );

      expect(localTurn.keep).toHaveBeenCalledWith(
        {
          organizationId: 'org-1',
          threadId: 'thread-1',
          turnId: 'turn-1',
          userId: 'user-1',
        },
        [card],
        undefined,
      );
    });

    it('keeps each card with the brand the tool ran under', async () => {
      await controller.execute(
        'get_posts',
        {
          context: {
            brandId: 'brand-1',
            threadId: 'thread-1',
            turnId: 'turn-1',
          },
          parameters: {},
        },
        apiKeyUser(MCP_SCOPES),
        request,
      );

      expect(localTurn.keep).toHaveBeenCalledWith(
        expect.objectContaining({ threadId: 'thread-1' }),
        [card],
        'brand-1',
      );
    });

    it("runs nothing when the thread is not the caller's", async () => {
      localTurn.assertOwner.mockRejectedValue(new ForbiddenException());

      await expect(
        controller.execute(
          'get_posts',
          {
            context: { threadId: 'thread-9', turnId: 'turn-1' },
            parameters: {},
          },
          apiKeyUser(MCP_SCOPES),
          request,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(executor.executeTool).not.toHaveBeenCalled();
      expect(localTurn.keep).not.toHaveBeenCalled();
    });

    it('refuses a thread without a turn', async () => {
      await expect(
        controller.execute(
          'get_posts',
          { context: { threadId: 'thread-1' }, parameters: {} },
          apiKeyUser(MCP_SCOPES),
          request,
        ),
      ).rejects.toMatchObject({ status: 400 });
      expect(executor.executeTool).not.toHaveBeenCalled();
    });

    it('keeps nothing for a call that names no turn', async () => {
      await controller.execute(
        'get_posts',
        { parameters: {} },
        apiKeyUser(MCP_SCOPES),
        request,
      );

      expect(localTurn.assertOwner).not.toHaveBeenCalled();
      expect(localTurn.keep).not.toHaveBeenCalled();
    });

    it("reads the cards only inside the caller's own organization, never a superadmin override", () => {
      expect(
        Reflect.getMetadata(
          TENANT_READ_POLICY,
          AgentToolsController.prototype.localTurnCards,
        ),
      ).toBe('owner');
    });
  });

  it('rejects confirmed direct publishing with only the legacy draft scope', async () => {
    await expect(
      controller.execute(
        'create_post',
        {
          parameters: {
            confirmed: true,
            contentId: 'content-1',
            platforms: ['linkedin'],
          },
        },
        apiKeyUser([ApiKeyScope.POSTS_DRAFT]),
        request,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
        requiredScopes: [ApiKeyScope.POSTS_PUBLISH],
      }),
    });
    expect(executor.executeTool).not.toHaveBeenCalled();
  });

  it.each([
    ['a numeric content reference', { confirmed: true, contentId: 42 }],
    ['no content reference', { confirmed: true }],
  ])(
    'fails closed for confirmed direct publishing with %s',
    async (_case, parameters) => {
      await expect(
        controller.execute(
          'create_post',
          { parameters },
          apiKeyUser([ApiKeyScope.POSTS_DRAFT]),
          request,
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
          requiredScopes: [ApiKeyScope.POSTS_PUBLISH],
        }),
      });
      expect(executor.executeTool).not.toHaveBeenCalled();
    },
  );

  describe('translating a video with an API key', () => {
    const translate = (scopes: string[]) =>
      controller.execute(
        'transform_media',
        {
          parameters: {
            languages: ['es'],
            operation: 'translate',
            videoId: 'video-1',
          },
        },
        apiKeyUser(scopes),
        request,
      );

    it('starts nothing for a posting key', async () => {
      await expect(translate([ApiKeyScope.POSTS_DRAFT])).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'API_KEY_SCOPE_REQUIRED' }),
      });
      expect(executor.executeTool).not.toHaveBeenCalled();
    });

    it('runs the tool for a key that may create videos', async () => {
      executor.executeTool.mockResolvedValue({
        creditsUsed: 0,
        data: { ids: ['output-1'] },
        success: true,
      });

      await expect(
        translate([ApiKeyScope.VIDEOS_CREATE]),
      ).resolves.toMatchObject({ data: { ids: ['output-1'] }, success: true });
    });
  });

  it('rejects scheduled agent publishing without the schedule scope', async () => {
    await expect(
      controller.execute(
        'schedule_post',
        {
          parameters: {
            postId: 'post-1',
            scheduledAt: '2026-07-27T10:00:00.000Z',
          },
        },
        apiKeyUser([ApiKeyScope.POSTS_DRAFT]),
        request,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
        requiredScopes: [ApiKeyScope.POSTS_SCHEDULE],
      }),
    });
    expect(executor.executeTool).not.toHaveBeenCalled();
  });

  it('passes server-captured entry independently of untrusted tool context', async () => {
    executor.executeTool.mockResolvedValue({ creditsUsed: 0, success: true });
    const generationEntry = {
      channel: GenerationEntryChannel.MCP,
      attribution: GenerationEntryAttribution.SERVER_VERIFIED,
    };
    await runWithActionOrigin(
      { origin: ActionOrigin.MCP, generationEntry },
      () =>
        controller.execute(
          'create_brand',
          { parameters: { label: 'Brand', confirmed: true } },
          apiKeyUser(MCP_SCOPES),
          request,
        ),
    );
    expect(executor.executeTool).toHaveBeenCalledWith(
      'create_brand',
      expect.anything(),
      expect.objectContaining({ generationEntry, organizationId: 'org-1' }),
    );
  });

  it('lets an organization admin tool reach its own role check without the superadmin flag', async () => {
    executor.executeTool.mockResolvedValue({ creditsUsed: 0, success: true });
    await expect(
      controller.execute(
        'create_brand_from_url',
        { parameters: { url: 'https://example.com' } },
        apiKeyUser(MCP_SCOPES),
        request,
      ),
    ).resolves.toMatchObject({ success: true });
  });

  it('keeps every other admin tool superadmin-only', async () => {
    await expect(
      controller.execute(
        'resolve_approval',
        { parameters: { approvalId: 'approval-1', decision: 'decline' } },
        apiKeyUser(MCP_SCOPES),
        request,
      ),
    ).rejects.toThrow('Tool resolve_approval requires admin');
  });

  describe('MCP generation brand requirement (#5786)', () => {
    const brandListing = {
      creditsUsed: 0,
      data: {
        brands: [
          { id: 'brand-1', label: 'Acme', name: 'acme' },
          { id: 'brand-2', label: '', name: 'Beta' },
        ],
      },
      success: true,
    };
    const asMcp = <T>(callback: () => T): T =>
      runWithActionOrigin({ origin: ActionOrigin.MCP }, callback);

    it.each([
      'generate',
      'generate_content',
      'generate_turbo_content',
      'enhance_prompt',
      'transform_media',
    ])(
      'rejects %s from MCP without brandId and lists the caller brands',
      async (name) => {
        executor.executeTool.mockReset();
        executor.executeTool.mockResolvedValueOnce(brandListing);

        const result = await asMcp(() =>
          controller.execute(
            name,
            { parameters: { prompt: 'x' } },
            apiKeyUser(MCP_SCOPES),
            request,
          ),
        );

        expect(executor.executeTool).toHaveBeenCalledTimes(1);
        expect(executor.executeTool).toHaveBeenCalledWith(
          'get_brands',
          {},
          expect.objectContaining({ organizationId: 'org-1' }),
        );
        expect(result).toMatchObject({
          creditsUsed: 0,
          data: {
            brands: [
              { id: 'brand-1', label: 'Acme' },
              { id: 'brand-2', label: 'Beta' },
            ],
            recoveryAction: 'select_brand',
          },
          success: false,
        });
        expect(JSON.stringify(result)).toContain(`${name} requires brandId`);
      },
    );

    it('does not substitute the API key default brand for a missing brandId', async () => {
      executor.executeTool.mockReset();
      executor.executeTool.mockResolvedValueOnce(brandListing);

      await asMcp(() =>
        controller.execute(
          'generate',
          { parameters: { prompt: 'x', type: 'image' } },
          { ...apiKeyUser(MCP_SCOPES), brandId: 'brand-1' },
          request,
        ),
      );

      expect(executor.executeTool).not.toHaveBeenCalledWith(
        'generate',
        expect.anything(),
        expect.anything(),
      );
    });

    it('dispatches an MCP generation that names its brand', async () => {
      executor.executeTool.mockReset();
      executor.executeTool.mockResolvedValueOnce({
        creditsUsed: 0,
        success: true,
      });

      await asMcp(() =>
        controller.execute(
          'generate',
          { parameters: { brandId: 'brand-1', prompt: 'x', type: 'image' } },
          apiKeyUser(MCP_SCOPES),
          request,
        ),
      );

      expect(executor.executeTool).toHaveBeenCalledTimes(1);
      expect(executor.executeTool).toHaveBeenCalledWith(
        'generate',
        { brandId: 'brand-1', prompt: 'x', type: 'image' },
        expect.anything(),
      );
    });

    it('leaves non-MCP callers on the in-app brand scope', async () => {
      executor.executeTool.mockReset();
      executor.executeTool.mockResolvedValueOnce({
        creditsUsed: 0,
        success: true,
      });

      await controller.execute(
        'generate',
        { parameters: { prompt: 'x', type: 'image' } },
        apiKeyUser(MCP_SCOPES),
        request,
      );

      expect(executor.executeTool).toHaveBeenCalledWith(
        'generate',
        { prompt: 'x', type: 'image' },
        expect.anything(),
      );
    });
  });

  describe('MCP draft brand choice (#10071)', () => {
    const listing = (brands: { id: string; label: string }[]) => ({
      creditsUsed: 0,
      data: { brands },
      success: true,
    });
    // Brand listing for get_brands; any other tool echoes the parameters it ran with.
    const withBrands = (brands: { id: string; label: string }[]) => {
      executor.executeTool.mockReset();
      executor.executeTool.mockImplementation(
        async (name: string, parameters: Record<string, unknown>) =>
          name === 'get_brands'
            ? listing(brands)
            : { creditsUsed: 0, data: { ranWith: parameters }, success: true },
      );
    };
    const asMcp = <T>(callback: () => T): T =>
      runWithActionOrigin({ origin: ActionOrigin.MCP }, callback);
    const draft = (parameters: Record<string, unknown>) =>
      asMcp(() =>
        controller.execute(
          'create_post',
          { parameters },
          apiKeyUser(MCP_SCOPES),
          request,
        ),
      );

    it('rejects create_post without brandId when the organization has several brands', async () => {
      withBrands([
        { id: 'brand-1', label: 'Acme' },
        { id: 'brand-2', label: 'Beta' },
      ]);

      const result = await draft({ content: 'draft' });

      expect(result).toMatchObject({
        data: {
          brands: [
            { id: 'brand-1', label: 'Acme' },
            { id: 'brand-2', label: 'Beta' },
          ],
          recoveryAction: 'select_brand',
        },
        success: false,
      });
      expect(JSON.stringify(result)).toContain('create_post requires brandId');
    });

    it('files the draft under the only brand when the organization has one', async () => {
      withBrands([{ id: 'brand-1', label: 'Acme' }]);

      const result = await draft({ content: 'draft' });

      expect(result).toMatchObject({
        data: { ranWith: { brandId: 'brand-1', content: 'draft' } },
        success: true,
      });
    });

    it('keeps the brand a draft names', async () => {
      withBrands([
        { id: 'brand-1', label: 'Acme' },
        { id: 'brand-2', label: 'Beta' },
      ]);

      const result = await draft({ brandId: 'brand-2', content: 'draft' });

      expect(result).toMatchObject({
        data: { ranWith: { brandId: 'brand-2', content: 'draft' } },
        success: true,
      });
    });

    it('leaves a draft with no brands on the caller default', async () => {
      withBrands([]);

      const result = await draft({ content: 'draft' });

      expect(result).toMatchObject({
        data: { ranWith: { content: 'draft' } },
        success: true,
      });
    });
  });

  it('strips a spoofed confirmation origin from direct tool execution', async () => {
    executor.executeTool.mockResolvedValue({
      creditsUsed: 0,
      success: true,
    });

    await controller.execute(
      'create_brand',
      {
        context: {
          confirmationOrigin: 'thread-ui-action',
        } as never,
        parameters: {
          confirmed: true,
          label: 'Spoofed Brand',
        },
      },
      apiKeyUser(MCP_SCOPES),
      request,
    );

    expect(executor.executeTool).toHaveBeenCalledWith(
      'create_brand',
      expect.objectContaining({ confirmed: true }),
      expect.not.objectContaining({
        confirmationOrigin: 'thread-ui-action',
      }),
    );
  });
  it('strips a client-asserted validated scope from direct tool execution', async () => {
    await controller.execute(
      'create_brand',
      {
        context: {
          validatedScope: { brandId: 'brand-2', organizationId: 'org-1' },
        } as never,
        parameters: { confirmed: true, label: 'Brand' },
      },
      apiKeyUser(MCP_SCOPES),
      request,
    );
    expect(executor.executeTool).toHaveBeenLastCalledWith(
      'create_brand',
      expect.anything(),
      expect.not.objectContaining({ validatedScope: expect.anything() }),
    );
  });

  it('authorizes a client-requested brand against the organization before dispatch (#5855)', async () => {
    executor.executeTool.mockResolvedValue({ creditsUsed: 0, success: true });
    agentScopeContextService.assertBrandAuthorized.mockResolvedValueOnce(
      undefined,
    );
    await controller.execute(
      'get_brands',
      { context: { brandId: 'brand-1' }, parameters: {} },
      apiKeyUser(MCP_SCOPES),
      request,
    );
    expect(agentScopeContextService.assertBrandAuthorized).toHaveBeenCalledWith(
      'brand-1',
      {
        userId: 'user-1',
        organizationId: 'org-1',
        isApiKey: true,
        scopes: MCP_SCOPES,
      },
    );
    expect(executor.executeTool.mock.calls.at(-1)?.[2]).toMatchObject({
      brandId: 'brand-1',
      organizationId: 'org-1',
    });
  });

  it('does not dispatch when the requested brand is outside the organization (#5855)', async () => {
    executor.executeTool.mockClear();
    agentScopeContextService.assertBrandAuthorized.mockRejectedValueOnce(
      new ForbiddenException('Requested brand is not available'),
    );
    await expect(
      controller.execute(
        'get_brands',
        { context: { brandId: 'foreign-brand' }, parameters: {} },
        apiKeyUser(MCP_SCOPES),
        request,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(executor.executeTool).not.toHaveBeenCalled();
  });

  it('never copies unlisted client context into the executor context even if validation is bypassed (#5898)', async () => {
    executor.executeTool.mockResolvedValue({ creditsUsed: 0, success: true });
    await controller.execute(
      'get_brands',
      {
        context: {
          agentMode: 'auto',
          creditGovernance: { agentDailyCreditCap: 1e9 },
          isWorkflowScoped: true,
          validatedScope: { organizationId: 'spoof-org' },
        } as never,
        parameters: {},
      },
      apiKeyUser(MCP_SCOPES),
      request,
    );
    const context = executor.executeTool.mock.calls.at(-1)?.[2];
    for (const field of [
      'agentMode',
      'creditGovernance',
      'isWorkflowScoped',
      'validatedScope',
    ]) {
      expect(context).not.toHaveProperty(field);
    }
    expect(context).toMatchObject({
      organizationId: 'org-1',
      userId: 'user-1',
    });
  });

  it('rejects client-injected reviewer authority for an ordinary user', async () => {
    await controller.execute(
      'create_post',
      {
        parameters: { content: 'draft' },
        context: {
          approvedApprovalId: 'apr-1',
          approvalReviewerAuthorized: true,
          hostSupportsApproval: true,
        } as never,
      },
      apiKeyUser([ApiKeyScope.POSTS_DRAFT]),
      request,
    );
    expect(executor.executeTool).toHaveBeenLastCalledWith(
      'create_post',
      expect.anything(),
      expect.objectContaining({
        approvalReviewerAuthorized: false,
        approvedApprovalId: 'apr-1',
        userId: 'user-1',
        organizationId: 'org-1',
      }),
    );
  });

  it('derives legitimate reviewer authority from authenticated superadmin state', async () => {
    await controller.execute(
      'create_post',
      {
        parameters: { content: 'draft' },
        context: { approvedApprovalId: 'apr-1' },
      },
      { ...apiKeyUser([ApiKeyScope.POSTS_DRAFT]), isSuperAdmin: true },
      request,
    );
    expect(executor.executeTool).toHaveBeenLastCalledWith(
      'create_post',
      expect.anything(),
      expect.objectContaining({
        approvalReviewerAuthorized: true,
        approvedApprovalId: 'apr-1',
      }),
    );
  });

  it('honors server request role revocation despite injected reviewer flags', async () => {
    await controller.execute(
      'create_post',
      {
        parameters: { content: 'draft' },
        context: {
          approvedApprovalId: 'apr-1',
          approvalReviewerAuthorized: true,
        } as never,
      },
      { ...apiKeyUser([ApiKeyScope.POSTS_DRAFT]), isSuperAdmin: true },
      { context: { isSuperAdmin: false } } as unknown as Request,
    );
    expect(executor.executeTool).toHaveBeenLastCalledWith(
      'create_post',
      expect.anything(),
      expect.objectContaining({ approvalReviewerAuthorized: false }),
    );
  });
});

describe('AgentToolsController reported publication contract', () => {
  const parameters = {
    brandId: 'brand-1',
    platform: 'twitter',
    publicationKind: 'post',
    url: 'https://x.com/alice/status/123',
    description: '',
    publicationDate: '2026-01-01T00:00:00.000Z',
  };
  async function fixture() {
    const posts = {
      recordExternalPublication: vi.fn().mockResolvedValue({
        postId: 'recorded',
        created: true,
        source: 'extension',
        observedVisibility: 'unknown',
      }),
    };
    const module = await Test.createTestingModule({
      providers: [
        AgentPublishToolHandler,
        { provide: PostsService, useValue: posts },
        {
          provide: AgentScopeContextService,
          useValue: {
            assertBrandAuthorized: vi.fn().mockResolvedValue(undefined),
            assertResourceBrand: vi.fn(),
          },
        },
        { provide: PostGroupsService, useValue: { scheduleTarget: vi.fn() } },
        {
          provide: LoggerService,
          useValue: {
            log: vi.fn(),
            error: vi.fn(),
            warn: vi.fn(),
            debug: vi.fn(),
          },
        },
      ],
    }).compile();
    const handler = module.get(AgentPublishToolHandler);
    const executor = {
      executeTool: vi.fn((_name, params, context) =>
        handler.recordExternalPublication(params, context),
      ),
    };
    const controller = new AgentToolsController(
      executor as unknown as AgentToolExecutorService,
      {} as UsersService,
      createMockLogger(),
      {
        evaluateToolResult: vi.fn(async ({ content }) => ({
          content,
          outcome: 'allowed',
        })),
      } as unknown as AgentUntrustedContentGateService,
      module.get(AgentScopeContextService),
      {} as AgentLocalTurnService,
      {} as AgentScheduleApprovalService,
    );
    return { posts, executor, controller };
  }
  it('uses authenticated canonical identity through the controller and real recording handler', async () => {
    const f = await fixture();
    const result = await f.controller.execute(
      'record_external_publication',
      { parameters, context: { brandId: 'brand-1' } },
      apiKeyUser([ApiKeyScope.POSTS_DRAFT]),
      request,
    );
    expect(result).toMatchObject({
      success: true,
      creditsUsed: 0,
      data: { postId: 'recorded', observedVisibility: 'unknown' },
    });
    expect(f.posts.recordExternalPublication).toHaveBeenCalledWith(parameters, {
      organizationId: 'org-1',
      userId: 'user-1',
      brandId: 'brand-1',
    });
  });
  it('rejects a read-only API key before execution', async () => {
    const f = await fixture();
    await expect(
      f.controller.execute(
        'record_external_publication',
        { parameters, context: { brandId: 'brand-1' } },
        apiKeyUser([ApiKeyScope.ANALYTICS_READ]),
        request,
      ),
    ).rejects.toThrow();
    expect(f.executor.executeTool).not.toHaveBeenCalled();
    expect(f.posts.recordExternalPublication).not.toHaveBeenCalled();
  });
  it.each(['other', undefined])(
    'rejects missing or mismatched context brand %s',
    async (brandId) => {
      const f = await fixture();
      await expect(
        f.controller.execute(
          'record_external_publication',
          { parameters, context: { brandId } },
          apiKeyUser([ApiKeyScope.POSTS_DRAFT]),
          request,
        ),
      ).rejects.toThrow();
      expect(f.posts.recordExternalPublication).not.toHaveBeenCalled();
    },
  );
  it.each(['organizationId', 'userId', 'status'])(
    'rejects forged input %s',
    async (field) => {
      const f = await fixture();
      await expect(
        f.controller.execute(
          'record_external_publication',
          {
            parameters: { ...parameters, [field]: 'forged' },
            context: { brandId: 'brand-1' },
          },
          apiKeyUser([ApiKeyScope.POSTS_DRAFT]),
          request,
        ),
      ).rejects.toThrow();
      expect(f.posts.recordExternalPublication).not.toHaveBeenCalled();
    },
  );
});

describe('POST /agent-tools/record_external_publication/execute', () => {
  it('records and replays through the actual controller, handler and scoped persistence method', async () => {
    const rows: unknown[] = [];
    const post = {
      findMany: vi.fn(async (args?: { where?: Record<string, unknown> }) =>
        // Thread adoption reads orphaned replies; none exist here.
        args?.where && 'parentId' in args.where ? [] : rows,
      ),
      create: vi.fn(async ({ data }: Prisma.PostCreateArgs) => {
        const captured = { ...data, id: 'http-captured' };
        rows.push(captured);
        return captured;
      }),
    };
    const tx = {
      brand: { findFirst: vi.fn().mockResolvedValue({ id: 'brand-1' }) },
      credential: { findMany: vi.fn().mockResolvedValue([]) },
      post,
      $queryRaw: vi.fn().mockResolvedValue([]),
    };
    const prisma = {
      $transaction: vi.fn((callback: (value: typeof tx) => Promise<unknown>) =>
        callback(tx),
      ),
      post,
    };
    const executor = { executeTool: vi.fn() };
    const module = await Test.createTestingModule({
      controllers: [AgentToolsController],
      providers: [
        AgentPublishToolHandler,
        PostsService,
        { provide: AgentLocalTurnService, useValue: {} },
        { provide: AgentScheduleApprovalService, useValue: {} },
        {
          provide: AgentScopeContextService,
          useValue: {
            assertBrandAuthorized: vi.fn().mockResolvedValue(undefined),
            assertResourceBrand: vi.fn(),
          },
        },
        { provide: PrismaService, useValue: prisma },
        {
          provide: OnboardingCreditGrantsService,
          useValue: { completeMissions: vi.fn() },
        },
        { provide: PostGroupsService, useValue: { scheduleTarget: vi.fn() } },
        { provide: AgentToolExecutorService, useValue: executor },
        { provide: UsersService, useValue: {} },
        {
          provide: LoggerService,
          useValue: {
            log: vi.fn(),
            debug: vi.fn(),
            error: vi.fn(),
            warn: vi.fn(),
          },
        },
        {
          provide: AgentUntrustedContentGateService,
          useValue: {
            evaluateToolResult: vi.fn(async ({ content }) => ({
              content,
              outcome: 'allowed',
            })),
          },
        },
      ],
    }).compile();
    const handler = module.get(AgentPublishToolHandler);
    executor.executeTool.mockImplementation((_name, parameters, ctx) =>
      handler.recordExternalPublication(parameters, ctx),
    );
    const app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe());
    const user = apiKeyUser([ApiKeyScope.POSTS_DRAFT]);
    app.use((req: Request, _res: Response, next: NextFunction) => {
      Object.assign(req, { user });
      next();
    });
    await app.init();
    try {
      const body = {
        parameters: {
          brandId: 'brand-1',
          platform: 'twitter',
          publicationKind: 'post',
          url: 'https://x.com/alice/status/123',
          description: 'Reported publication',
          publicationDate: '2026-01-01T00:00:00.000Z',
        },
        context: { brandId: 'brand-1' },
      };
      // Client-asserted identity is rejected outright (#5898), not ignored.
      await httpRequest(app.getHttpServer())
        .post('/agent-tools/record_external_publication/execute')
        .send({
          ...body,
          context: {
            ...body.context,
            organizationId: 'forged-organization',
            userId: 'forged-user',
          },
        })
        .expect(400);
      expect(executor.executeTool).not.toHaveBeenCalled();
      const first = await httpRequest(app.getHttpServer())
        .post('/agent-tools/record_external_publication/execute')
        .send(body)
        .expect(201);
      expect(first.body).toMatchObject({
        success: true,
        creditsUsed: 0,
        data: {
          postId: 'http-captured',
          created: true,
          source: 'extension',
          observedVisibility: 'unknown',
        },
      });
      const replay = await httpRequest(app.getHttpServer())
        .post('/agent-tools/record_external_publication/execute')
        .send(body)
        .expect(201);
      expect(replay.body.data).toMatchObject({
        postId: 'http-captured',
        created: false,
      });
      expect(post.create).toHaveBeenCalledOnce();
      expect(post.create.mock.calls[0][0].data).toMatchObject({
        organizationId: 'org-1',
        userId: 'user-1',
        brandId: 'brand-1',
      });
      await httpRequest(app.getHttpServer())
        .post('/agent-tools/record_external_publication/execute')
        .send({
          ...body,
          parameters: { ...body.parameters, status: 'published' },
        })
        .expect(400);
      user.scopes = [ApiKeyScope.ANALYTICS_READ];
      await httpRequest(app.getHttpServer())
        .post('/agent-tools/record_external_publication/execute')
        .send(body)
        .expect(403);
      expect(post.create).toHaveBeenCalledOnce();
    } finally {
      await app.close();
    }
  });
});
