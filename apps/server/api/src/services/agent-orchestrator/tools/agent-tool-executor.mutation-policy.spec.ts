import { organizationIssuerLookup } from '@api/authorization/brand-access/actor-api-key.fixture';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import {
  MCP_ORIGIN_UNVERIFIED_ERROR,
  UNSUPPORTED_APPROVAL_ERROR,
} from '@genfeedai/mcp-kit';
import 'reflect-metadata';
import {
  getActionOriginContext,
  runWithActionOrigin,
} from '@api/action-origin/action-origin.context';
import type { SystemWorkflowActionExecutor } from '@api/collections/workflows/system-workflow-runner.service';
import {
  AgentToolExecutorService,
  type ToolExecutionContext,
} from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentToolMutationAuthorizationService } from '@api/services/agent-orchestrator/tools/agent-tool-mutation-authorization.service';
import { resolveToolSchedulePrincipal } from '@api/services/agent-orchestrator/utils/agent-initiating-principal.util';
import { buildLogicalWriteKey } from '@genfeedai/actions/server';
import { ActionOrigin, ApiKeyScope } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const deployment = vi.hoisted(() => ({ cloud: false }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => deployment.cloud,
}));

function createWorkflowRunner() {
  const executors = new Map<string, SystemWorkflowActionExecutor>();
  const workflows = new Set<string>();
  return {
    registerAction: vi.fn(
      (actionId: string, executor: SystemWorkflowActionExecutor) => {
        executors.set(actionId, executor);
      },
    ),
    registerWorkflow: vi.fn((definition: { canonicalId: string }) => {
      workflows.add(definition.canonicalId);
    }),
    runWorkflow: vi.fn(
      async (request: {
        actionType: string;
        canonicalId: string;
        inputValues?: Record<string, unknown>;
        organizationId: string;
        runtimeContext?: unknown;
        userId?: string;
      }) => {
        if (!workflows.has(request.canonicalId)) {
          throw new Error(`Missing test workflow ${request.canonicalId}`);
        }
        const executor = executors.get(request.actionType);
        if (!executor) {
          throw new Error(`Missing test action ${request.actionType}`);
        }
        const result = await executor({
          context: {
            organizationId: request.organizationId,
            runId: 'run-1',
            userId: request.userId ?? testId('user'),
            workflowId: 'workflow-1',
            workflowVersionId: 'workflow-version-1',
          },
          input:
            request.inputValues?.parameters &&
            typeof request.inputValues.parameters === 'object' &&
            !Array.isArray(request.inputValues.parameters)
              ? (request.inputValues.parameters as Record<string, unknown>)
              : {},
          provenance: {
            executionId: 'execution-1',
            workflowId: 'workflow-1',
            workflowLabel: request.canonicalId,
          },
          runtimeContext: request.runtimeContext,
        });
        return { provenance: { executionId: 'execution-1' }, result };
      },
    ),
  };
}

describe('AgentToolExecutorService mutation policy', () => {
  const logger = createMockLogger();
  const publishHandler = {
    createPost: vi.fn(),
    schedulePost: vi.fn(),
    handles: vi.fn(() => false),
    execute: vi.fn(),
  };
  const workspaceHandler = { getAccount: vi.fn() };
  const instagramHandler = {
    handles: vi.fn(() => false),
    execute: vi.fn(),
  };
  const xActionsHandler = {
    handles: vi.fn(() => false),
    execute: vi.fn(),
  };
  const threadHandler = {
    handles: vi.fn((toolName: string) =>
      ['draft_thread', 'add_thread_posts', 'add_first_comment'].includes(
        toolName,
      ),
    ),
    execute: vi.fn(),
  };

  let mcpApprovals: {
    attachResult: ReturnType<typeof vi.fn>;
    claimExecution: ReturnType<typeof vi.fn>;
    createPending: ReturnType<typeof vi.fn>;
    findActiveByIdempotencyKey: ReturnType<typeof vi.fn>;
    findOwned: ReturnType<typeof vi.fn>;
    resolve: ReturnType<typeof vi.fn>;
  };
  let membersService: { findOne: ReturnType<typeof vi.fn> };
  let service: AgentToolExecutorService;
  let mutationAuthorizationService: AgentToolMutationAuthorizationService;

  beforeEach(() => {
    vi.clearAllMocks();
    deployment.cloud = false;
    mcpApprovals = {
      attachResult: vi.fn(),
      claimExecution: vi.fn().mockResolvedValue(true),
      createPending: vi.fn().mockResolvedValue({
        id: 'apr-1',
        status: 'PENDING',
        toolName: 'create_post',
      }),
      findActiveByIdempotencyKey: vi.fn().mockResolvedValue(null),
      findOwned: vi.fn(),
      resolve: vi.fn(),
    };
    const workflowRunner = createWorkflowRunner();
    const unused = {} as never;
    const memberRoles: Record<string, string> = {
      [testId('requester')]: 'user',
      [testId('member')]: 'user',
      [testId('org-admin')]: 'admin',
      [testId('org-owner')]: 'owner',
    };
    membersService = {
      findOne: vi.fn(async (query: { userId: string }) =>
        memberRoles[query.userId]
          ? { role: { key: memberRoles[query.userId] } }
          : null,
      ),
    };
    mutationAuthorizationService = new AgentToolMutationAuthorizationService(
      logger,
      mcpApprovals as never,
      undefined,
      undefined,
      membersService as never,
    );
    service = new AgentToolExecutorService(
      logger,
      { scopeToolResultHrefs: vi.fn(async (result) => result) } as never,
      unused,
      unused,
      publishHandler as never,
      unused,
      unused,
      instagramHandler as never,
      xActionsHandler as never,
      unused,
      workspaceHandler as never,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      mutationAuthorizationService,
      { assertConsequentialBoundary: vi.fn() } as never,
      undefined,
      workflowRunner as never,
    );
    Object.assign(service, {
      brandAccessService: brandAccessFixture(),
      workObjects: { assertReady: vi.fn().mockResolvedValue(undefined) },
      generationSettingsHandler: { handles: vi.fn().mockReturnValue(false) },
      voiceHandler: { handlesList: vi.fn().mockReturnValue(false) },
      avatarTwinHandler: { handlesList: vi.fn().mockReturnValue(false) },
      threadHandler,
    });
    service.onModuleInit();
  });

  it('reauthorizes a staged approval after assignment revocation before claiming or dispatching it', async () => {
    deployment.cloud = true;
    const member = { role: { key: 'user' }, brands: [{ id: testId('brand') }] };
    const findMember = vi.fn(async () => member);
    const policy = new BrandAccessService({
      member: { findFirst: findMember },
      brand: {
        findFirst: vi.fn(async () =>
          member.brands.length ? { id: testId('brand') } : null,
        ),
      },
    } as never);
    Object.assign(service, { brandAccessService: policy });
    const authorize = vi
      .spyOn(mutationAuthorizationService, 'authorize')
      .mockResolvedValue({ kind: 'execute' });
    publishHandler.createPost.mockResolvedValue({
      success: true,
      creditsUsed: 0,
    });
    const caller = context({ brandId: testId('brand') });
    expect(
      (await service.executeTool('create_post', { content: 'Draft' }, caller))
        .success,
    ).toBe(true);
    member.brands = [];
    findMember.mockClear();
    authorize.mockClear();
    publishHandler.createPost.mockClear();
    const denied = await service.executeTool(
      'create_post',
      { content: 'Draft' },
      { ...caller, approvedApprovalId: 'cached-approval' },
    );
    expect(denied.success).toBe(false);
    expect(denied.error).toContain('No brand is assigned to you');
    expect(authorize).not.toHaveBeenCalled();
    expect(mcpApprovals.claimExecution).not.toHaveBeenCalled();
    expect(publishHandler.createPost).not.toHaveBeenCalled();
    expect(findMember).toHaveBeenCalledOnce();
    authorize.mockRestore();
  });

  it('applies the real effective key-role cap to owner-issued tool requests', async () => {
    deployment.cloud = true;
    const findMember = vi
      .fn()
      .mockResolvedValue({ role: { key: 'owner' }, brands: [] });
    const brandLookup = vi.fn(
      async (input: { where: { AND: Array<{ id?: { in: string[] } }> } }) =>
        input.where.AND.some(
          (where) =>
            where.id &&
            typeof where.id === 'object' &&
            where.id.in.length === 0,
        )
          ? null
          : { id: testId('brand') },
    );
    Object.assign(service, {
      brandAccessService: new BrandAccessService({
        organization: {
          findFirst: organizationIssuerLookup(
            vi.fn().mockResolvedValue({
              scopes: ['brands:read', ApiKeyScope.POSTS_DRAFT],
            }),
            testId('org'),
          ),
        },
        member: { findFirst: findMember },
        brand: { findFirst: brandLookup },
      } as never),
    });
    const denied = await service.executeTool(
      'create_post',
      { content: 'Draft' },
      context({
        brandId: testId('brand'),
        apiKeyContext: {
          isApiKey: true,
          apiKeyId: testId('key'),
          scopes: ['brands:read', ApiKeyScope.POSTS_DRAFT],
        },
      }),
    );
    expect(denied.success).toBe(false);
    expect(denied.error).toContain('Brand access denied');
    expect(mcpApprovals.createPending).not.toHaveBeenCalled();
    expect(publishHandler.createPost).not.toHaveBeenCalled();
    expect(brandLookup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: testId('org'),
          isDeleted: false,
          AND: [
            { organizationId: testId('org'), isDeleted: false, id: { in: [] } },
            { id: testId('brand') },
          ],
        },
      }),
    );
  });

  const context = (
    overrides: Partial<ToolExecutionContext> = {},
  ): ToolExecutionContext => ({
    organizationId: testId('org'),
    userId: testId('user'),
    ...(overrides.threadId
      ? {
          validatedScope: {
            threadId: overrides.threadId,
            brandId: 'brand-1',
            contextVersion: 1,
          } as ToolExecutionContext['validatedScope'],
        }
      : {}),
    ...overrides,
  });

  it('discards an injected draft constraint before authorization and dispatch without mutating the caller', async () => {
    const authorize = vi
      .spyOn(mutationAuthorizationService, 'authorize')
      .mockResolvedValue({ kind: 'execute' });
    publishHandler.createPost.mockResolvedValue({
      success: true,
      creditsUsed: 0,
    });
    const caller = context({ proactiveTextDraftOnly: true });
    expect(
      (await service.executeTool('create_post', { content: 'Draft' }, caller))
        .success,
    ).toBe(true);
    expect(authorize.mock.calls[0][2]).not.toHaveProperty(
      'proactiveTextDraftOnly',
    );
    expect(publishHandler.createPost.mock.calls[0][1]).not.toHaveProperty(
      'proactiveTextDraftOnly',
    );
    expect(caller.proactiveTextDraftOnly).toBe(true);
    authorize.mockRestore();
  });

  it('transports only the newly issued draft-only decision through the existing workflow dispatch', async () => {
    const authorize = vi
      .spyOn(mutationAuthorizationService, 'authorize')
      .mockResolvedValue({
        kind: 'execute',
        constraint: 'proactive-text-draft-only',
      });
    publishHandler.createPost.mockResolvedValue({
      success: true,
      creditsUsed: 0,
    });
    const caller = context({
      isProactive: true,
      runId: 'outer-run',
      strategyId: 'strategy',
    });
    const params = { content: 'Draft', platforms: ['linkedin'] };
    expect(
      (await service.executeTool('create_post', params, caller)).success,
    ).toBe(true);
    expect(authorize.mock.calls[0][2]).not.toHaveProperty(
      'proactiveTextDraftOnly',
    );
    expect(publishHandler.createPost).toHaveBeenCalledWith(
      params,
      expect.objectContaining({
        proactiveTextDraftOnly: true,
        runId: 'outer-run',
      }),
    );
    expect(caller).not.toHaveProperty('proactiveTextDraftOnly');
    expect(params).not.toHaveProperty('confirmed');
    expect(mcpApprovals.createPending).not.toHaveBeenCalled();
    authorize.mockRestore();
  });

  it('fails closed when a draft constraint is returned for a different tool', async () => {
    const authorize = vi
      .spyOn(mutationAuthorizationService, 'authorize')
      .mockResolvedValue({
        kind: 'execute',
        constraint: 'proactive-text-draft-only',
      });
    const result = await service.executeTool('get_account', {}, context());
    expect(result.success).toBe(false);
    expect(result.error).toContain(
      'Draft-only authorization is limited to create_post',
    );
    expect(workspaceHandler.getAccount).not.toHaveBeenCalled();
    authorize.mockRestore();
  });

  it('never dispatches after the mocked authorizer returns a failed decision', async () => {
    const authorize = vi
      .spyOn(mutationAuthorizationService, 'authorize')
      .mockResolvedValue({
        kind: 'return',
        result: { success: false, creditsUsed: 0, error: 'Untrusted run' },
      });
    const result = await service.executeTool(
      'create_post',
      { content: 'Draft' },
      context({ proactiveTextDraftOnly: true }),
    );
    expect(result).toEqual({
      success: false,
      creditsUsed: 0,
      error: 'Untrusted run',
    });
    expect(publishHandler.createPost).not.toHaveBeenCalled();
    expect(mcpApprovals.createPending).not.toHaveBeenCalled();
    authorize.mockRestore();
  });

  it.each([
    ['add_thread_posts', { postId: 'post-1', posts: ['One', 'Two'] }],
    ['add_first_comment', { postId: 'post-1', comment: 'Link below' }],
  ])(
    'queues %s for approval and saves nothing until it is approved',
    async (toolName, params) => {
      const result = await service.executeTool(
        toolName as never,
        params,
        context({ hostSupportsApproval: true, threadId: testId('thread') }),
      );

      expect(result.success).toBe(true);
      expect(result.requiresConfirmation).toBe(true);
      expect(result.approvalStatus).toBe('pending');
      expect(mcpApprovals.createPending).toHaveBeenCalledTimes(1);
      expect(threadHandler.execute).not.toHaveBeenCalled();
    },
  );

  it('rejects add_thread_posts on a host with no approval mechanism', async () => {
    const result = await service.executeTool(
      'add_thread_posts',
      { postId: 'post-1', posts: ['One'] },
      context({ hostSupportsApproval: false }),
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe(UNSUPPORTED_APPROVAL_ERROR);
    expect(threadHandler.execute).not.toHaveBeenCalled();
  });

  it('runs draft_thread without an approval record because it adds nothing to the thread', async () => {
    threadHandler.execute.mockResolvedValue({ success: true, creditsUsed: 0 });
    const result = await service.executeTool(
      'draft_thread',
      { postId: 'post-1', count: 3 },
      context({ hostSupportsApproval: true, threadId: testId('thread') }),
    );

    expect(result.success).toBe(true);
    expect(threadHandler.execute).toHaveBeenCalledWith(
      'draft_thread',
      { postId: 'post-1', count: 3 },
      expect.objectContaining({ organizationId: testId('org') }),
    );
    expect(mcpApprovals.createPending).not.toHaveBeenCalled();
  });

  it('executes add_thread_posts once its exact approval is redeemed', async () => {
    const params = { postId: 'post-1', posts: ['One', 'Two'] };
    mcpApprovals.findOwned.mockResolvedValue({
      id: 'apr-1',
      arguments: params,
      isDeleted: false,
      status: 'APPROVED',
      userId: testId('user'),
      toolName: 'add_thread_posts',
      idempotencyKey: buildLogicalWriteKey({
        arguments: params,
        organizationId: testId('org'),
        userId: testId('user'),
        toolName: 'add_thread_posts',
      }),
    });
    threadHandler.execute.mockResolvedValue({ success: true, creditsUsed: 0 });

    const result = await service.executeTool(
      'add_thread_posts',
      params,
      context({ approvedApprovalId: 'apr-1' }),
    );

    expect(result.success).toBe(true);
    expect(threadHandler.execute).toHaveBeenCalledTimes(1);
  });

  it('replays a stored partial failure instead of saving the same replies again', async () => {
    mcpApprovals.findActiveByIdempotencyKey.mockResolvedValue({
      id: 'apr-1',
      status: 'APPROVED',
      toolName: 'add_thread_posts',
      result: {
        creditsUsed: 0,
        data: { remainingPosts: ['Two'] },
        error: 'Saved 1 of 2 replies before a save failed.',
        success: false,
      },
    });

    const result = await service.executeTool(
      'add_thread_posts',
      { postId: 'post-1', posts: ['One', 'Two'] },
      context({ hostSupportsApproval: true }),
    );

    expect(result.success).toBe(false);
    expect(result.data).toEqual({ remainingPosts: ['Two'] });
    expect(threadHandler.execute).not.toHaveBeenCalled();
  });

  it('rejects approval-required tools on a host with no approval mechanism', async () => {
    const result = await service.executeTool(
      'create_post',
      { content: 'hello' },
      context({ hostSupportsApproval: false }),
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe(UNSUPPORTED_APPROVAL_ERROR);
    expect(publishHandler.createPost).not.toHaveBeenCalled();
    expect(mcpApprovals.createPending).not.toHaveBeenCalled();
  });

  it('saves a text draft at once when the MCP origin proof is verified', async () => {
    publishHandler.createPost.mockResolvedValue({
      creditsUsed: 0,
      data: { id: 'post-1' },
      success: true,
    });

    const result = await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      service.executeTool('create_post', { content: 'hello' }, context()),
    );

    expect(result.success).toBe(true);
    expect(publishHandler.createPost).toHaveBeenCalledTimes(1);
    expect(mcpApprovals.createPending).not.toHaveBeenCalled();
  });

  it('names an MCP origin proof mismatch instead of blaming the host, and saves nothing', async () => {
    const result = await runWithActionOrigin(
      { isMcpOriginProofRejected: true, origin: ActionOrigin.API },
      () => service.executeTool('create_post', { content: 'hello' }, context()),
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe(MCP_ORIGIN_UNVERIFIED_ERROR);
    expect(publishHandler.createPost).not.toHaveBeenCalled();
    expect(mcpApprovals.createPending).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('GENFEEDAI_API_KEY'),
      expect.any(String),
    );
  });

  it('keeps the host error for a plain API caller that sent no MCP proof', async () => {
    const result = await runWithActionOrigin({ origin: ActionOrigin.API }, () =>
      service.executeTool('create_post', { content: 'hello' }, context()),
    );

    expect(result.error).toBe(UNSUPPORTED_APPROVAL_ERROR);
  });

  it('rejects approval-required tools when host capability is omitted', async () => {
    const result = await service.executeTool(
      'create_post',
      { content: 'hello' },
      context(),
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe(UNSUPPORTED_APPROVAL_ERROR);
    expect(publishHandler.createPost).not.toHaveBeenCalled();
    expect(mcpApprovals.createPending).not.toHaveBeenCalled();
  });

  it.each(['schedule_post', 'get_account'] as const)(
    'executes %s without approval lookups when host capability is omitted',
    async (toolName) => {
      const handler =
        toolName === 'schedule_post'
          ? publishHandler.schedulePost
          : workspaceHandler.getAccount;
      handler.mockResolvedValue({ creditsUsed: 0, success: true });
      mcpApprovals.findActiveByIdempotencyKey.mockRejectedValue(
        new Error('Approval storage unavailable'),
      );

      const result = await service.executeTool(toolName, {}, context());

      expect(result.success).toBe(true);
      expect(handler).toHaveBeenCalledTimes(1);
      expect(mcpApprovals.findActiveByIdempotencyKey).not.toHaveBeenCalled();
      expect(mcpApprovals.createPending).not.toHaveBeenCalled();
    },
  );

  it('rejects a mismatched approval id even for a direct action', async () => {
    mcpApprovals.findOwned.mockResolvedValue({
      id: 'apr-1',
      arguments: { content: 'approved' },
      isDeleted: false,
      status: 'APPROVED',
      userId: testId('user'),
      toolName: 'create_post',
    });

    const result = await service.executeTool(
      'schedule_post',
      { content: 'approved' },
      context({ approvedApprovalId: 'apr-1' }),
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe(
      'Approval does not authorize this exact tool invocation',
    );
    expect(mcpApprovals.findOwned).toHaveBeenCalledWith('apr-1', testId('org'));
    expect(publishHandler.schedulePost).not.toHaveBeenCalled();
  });

  it('fails clearly when an approval host has no approval storage', async () => {
    Reflect.set(mutationAuthorizationService, 'mcpApprovalsService', undefined);
    const result = await service.executeTool(
      'create_post',
      { content: 'hello' },
      context({ hostSupportsApproval: true }),
    );
    expect(result.success).toBe(false);
    expect(result.error).toContain('Approval service unavailable');
    expect(result.requiresConfirmation).not.toBe(true);
    expect(publishHandler.createPost).not.toHaveBeenCalled();
  });

  it('persists a pending call and does not execute on an approval host', async () => {
    const result = await service.executeTool(
      'create_post',
      { content: 'hello' },
      context({ hostSupportsApproval: true, threadId: testId('thread') }),
    );

    expect(result.success).toBe(true);
    expect(result.requiresConfirmation).toBe(true);
    expect(result.approvalStatus).toBe('pending');
    expect(result.approvalId).toBe('apr-1');
    expect(mcpApprovals.createPending).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      'create_post',
      { content: 'hello' },
      {
        generationContext: {
          attachmentUrls: undefined,
          generationModelOverride: undefined,
          generationSettings: undefined,
        },
        threadId: testId('thread'),
        scope: expect.objectContaining({
          brandId: 'brand-1',
          contextVersion: 1,
          threadId: testId('thread'),
        }),
      },
    );
    expect(publishHandler.createPost).not.toHaveBeenCalled();
  });

  it.each([true, undefined])(
    'executes a trusted approval once and replays with host capability %s',
    async (hostSupportsApproval) => {
      publishHandler.createPost.mockResolvedValue({
        creditsUsed: 0,
        data: { id: 'post-1' },
        success: true,
      });

      const first = await service.executeTool(
        'create_post',
        { content: 'hello' },
        context({
          confirmationOrigin: 'thread-ui-action',
          hostSupportsApproval,
        }),
      );
      expect(first.success).toBe(true);
      expect(publishHandler.createPost).toHaveBeenCalledTimes(1);

      mcpApprovals.findActiveByIdempotencyKey.mockResolvedValue({
        id: 'apr-1',
        result: { creditsUsed: 0, data: { id: 'post-1' }, success: true },
        status: 'APPROVED',
        toolName: 'create_post',
      });
      publishHandler.createPost.mockClear();

      const retry = await service.executeTool(
        'create_post',
        { content: 'hello' },
        context({
          confirmationOrigin: 'thread-ui-action',
          hostSupportsApproval,
        }),
      );
      expect(retry.success).toBe(true);
      expect(retry.data).toEqual({ id: 'post-1' });
      expect(publishHandler.createPost).not.toHaveBeenCalled();
    },
  );

  it.each<[string, Partial<ToolExecutionContext>, true | undefined]>([
    ['the person in the app', {}, true],
    [
      'an API key',
      {
        apiKeyContext: {
          apiKeyId: testId('key'),
          isApiKey: true,
          scopes: ['posts:draft', 'posts:publish', 'posts:schedule'],
        },
      },
      undefined,
    ],
    [
      'a stored turn an API key started',
      {
        initiatingPrincipal: {
          apiKeyId: testId('key'),
          isApiKey: true,
          organizationId: testId('org'),
          scopes: ['posts:draft', 'posts:publish', 'posts:schedule'],
          userId: testId('user'),
        },
      },
      undefined,
    ],
  ])(
    'records a confirmed card from %s as a person approval only when it is one',
    async (_name, caller, isMemberConfirmedInThread) => {
      Object.assign(service, {
        brandAccessService: new BrandAccessService({
          apiKey: {
            findFirst: vi.fn().mockResolvedValue({
              id: testId('key'),
              isRevoked: false,
              metadata: {},
              scopes: ['posts:draft', 'posts:publish', 'posts:schedule'],
            }),
          },
          brand: {
            findFirst: vi.fn().mockResolvedValue({ id: testId('brand') }),
          },
          member: {
            findFirst: vi.fn().mockResolvedValue({
              brands: [],
              role: { key: 'admin' },
            }),
          },
        } as never),
      });
      let seen: ReturnType<typeof getActionOriginContext> | undefined;
      publishHandler.createPost.mockImplementation(async () => {
        seen = getActionOriginContext();
        return { creditsUsed: 0, data: { id: 'post-1' }, success: true };
      });

      const result = await service.executeTool(
        'create_post',
        { content: 'hello' },
        context({ confirmationOrigin: 'thread-ui-action', ...caller }),
      );

      expect(result.success).toBe(true);
      expect(seen?.isMemberConfirmedInThread).toBe(isMemberConfirmedInThread);
    },
  );

  it('rejects changed arguments under an approved action id', async () => {
    mcpApprovals.findOwned.mockResolvedValue({
      id: 'apr-1',
      arguments: { content: 'approved' },
      isDeleted: false,
      status: 'APPROVED',
      userId: testId('user'),
      toolName: 'create_post',
      idempotencyKey: buildLogicalWriteKey({
        arguments: { content: 'approved' },
        organizationId: testId('org'),
        userId: testId('user'),
        toolName: 'create_post',
      }),
    });
    const result = await service.executeTool(
      'create_post',
      { content: 'changed' },
      context({ approvedApprovalId: 'apr-1', hostSupportsApproval: true }),
    );
    expect(result.success).toBe(false);
    expect(publishHandler.createPost).not.toHaveBeenCalled();
    expect(mcpApprovals.createPending).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'replays the persisted result envelope with success=%s',
    async (success) => {
      mcpApprovals.findActiveByIdempotencyKey.mockResolvedValue({
        id: 'apr-1',
        status: 'APPROVED',
        toolName: 'create_post',
        result: {
          creditsUsed: 7,
          data: { id: 'post-1' },
          success,
          ...(!success ? { error: 'Provider failed' } : {}),
        },
      });
      const result = await service.executeTool(
        'create_post',
        { content: 'hello' },
        context({ hostSupportsApproval: true }),
      );
      expect(result).toMatchObject({
        success,
        creditsUsed: 0,
        data: { id: 'post-1' },
      });
      if (!success) expect(result.error).toBe('Provider failed');
      expect(publishHandler.createPost).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      userId: testId('requester'),
      storedThread: undefined,
      requestedThread: undefined,
      allowed: true,
    },
    {
      userId: testId('requester'),
      storedThread: 'requester-thread',
      requestedThread: 'requester-thread',
      allowed: true,
    },
    {
      userId: testId('reviewer'),
      storedThread: undefined,
      requestedThread: undefined,
      allowed: false,
    },
    {
      userId: testId('requester'),
      storedThread: 'requester-thread',
      requestedThread: undefined,
      allowed: false,
    },
    {
      userId: testId('requester'),
      storedThread: 'requester-thread',
      requestedThread: 'other-thread',
      allowed: false,
    },
  ])(
    'binds explicit redemption to stored user and thread: %j',
    async ({ userId, storedThread, requestedThread, allowed }) => {
      mcpApprovals.findOwned.mockResolvedValue({
        id: 'apr-1',
        arguments: { content: 'hello' },
        isDeleted: false,
        status: 'APPROVED',
        userId: testId('requester'),
        toolName: 'create_post',
        idempotencyKey: buildLogicalWriteKey({
          arguments: { content: 'hello' },
          organizationId: testId('org'),
          userId: testId('requester'),
          threadId: storedThread,
          ...(storedThread
            ? { scope: { brandId: 'brand-1', contextVersion: 1 } }
            : {}),
          toolName: 'create_post',
        }),
      });
      publishHandler.createPost.mockResolvedValue({
        success: true,
        creditsUsed: 0,
        data: { id: 'post-1' },
      });
      const result = await service.executeTool(
        'create_post',
        { content: 'hello' },
        context({
          approvedApprovalId: 'apr-1',
          hostSupportsApproval: true,
          userId,
          threadId: requestedThread,
        }),
      );
      expect(result.success).toBe(allowed);
      if (allowed) {
        expect(mcpApprovals.claimExecution).toHaveBeenCalledTimes(1);
        expect(publishHandler.createPost).toHaveBeenCalledTimes(1);
      } else {
        expect(result.error).toContain('does not authorize');
        expect(mcpApprovals.claimExecution).not.toHaveBeenCalled();
        expect(publishHandler.createPost).not.toHaveBeenCalled();
      }
    },
  );

  it.each([
    { storedThread: undefined, storedScope: undefined, allowed: true },
    {
      storedThread: 'requester-thread',
      storedScope: undefined,
      allowed: false,
    },
    {
      storedThread: undefined,
      storedScope: { brandId: 'brand-1', contextVersion: 1 },
      allowed: false,
    },
    {
      storedThread: 'requester-thread',
      storedScope: { brandId: 'brand-1', contextVersion: 1 },
      allowed: false,
    },
  ])(
    'allows a server-authorized reviewer only for stored threadless, scopeless intent %j',
    async ({ storedThread, storedScope, allowed }) => {
      mcpApprovals.findOwned.mockResolvedValue({
        id: 'apr-1',
        arguments: { content: 'hello' },
        isDeleted: false,
        status: 'APPROVED',
        userId: testId('requester'),
        toolName: 'create_post',
        idempotencyKey: buildLogicalWriteKey({
          arguments: { content: 'hello' },
          organizationId: testId('org'),
          userId: testId('requester'),
          threadId: storedThread,
          scope: storedScope,
          toolName: 'create_post',
        }),
      });
      publishHandler.createPost.mockResolvedValue({
        success: true,
        creditsUsed: 0,
        data: { id: 'post-1' },
      });
      const result = await service.executeTool(
        'create_post',
        { content: 'hello' },
        context({
          approvedApprovalId: 'apr-1',
          approvalReviewerAuthorized: true,
          userId: testId('reviewer'),
        }),
      );
      expect(result.success).toBe(allowed);
      if (allowed) {
        expect(mcpApprovals.claimExecution).toHaveBeenCalledWith(
          'apr-1',
          testId('org'),
        );
        expect(publishHandler.createPost).toHaveBeenCalledTimes(1);
      } else {
        expect(result.error).toContain('does not authorize');
        expect(mcpApprovals.claimExecution).not.toHaveBeenCalled();
        expect(publishHandler.createPost).not.toHaveBeenCalled();
      }
    },
  );

  describe('organization-admin redemption of an approved write', () => {
    const queued = (overrides: Record<string, unknown> = {}) => ({
      id: 'apr-1',
      arguments: { content: 'hello' },
      isDeleted: false,
      status: 'APPROVED',
      userId: testId('requester'),
      toolName: 'create_post',
      idempotencyKey: buildLogicalWriteKey({
        arguments: { content: 'hello' },
        organizationId: testId('org'),
        userId: testId('requester'),
        toolName: 'create_post',
      }),
      ...overrides,
    });
    const redeem = (overrides: Partial<ToolExecutionContext> = {}) =>
      service.executeTool(
        'create_post',
        { content: 'hello' },
        context({
          approvedApprovalId: 'apr-1',
          hostSupportsApproval: true,
          userId: testId('org-admin'),
          ...overrides,
        }),
      );

    beforeEach(() => {
      publishHandler.createPost.mockResolvedValue({
        success: true,
        creditsUsed: 0,
        data: { id: 'post-1' },
      });
    });

    it.each(['org-admin', 'org-owner'])(
      'executes once as the recorded user when %s redeems',
      async (reviewer) => {
        mcpApprovals.findOwned.mockResolvedValue(queued());
        const result = await redeem({ userId: testId(reviewer) });
        expect(result.success).toBe(true);
        expect(mcpApprovals.claimExecution).toHaveBeenCalledTimes(1);
        expect(publishHandler.createPost).toHaveBeenCalledTimes(1);
        expect(publishHandler.createPost.mock.calls[0][1]).toMatchObject({
          organizationId: testId('org'),
          userId: testId('requester'),
        });
      },
    );

    describe('schedule authority of a reviewer redemption (#6689)', () => {
      const principalOf = (userId: string) => ({
        isApiKey: false,
        organizationId: testId('org'),
        scopes: [] as string[],
        userId,
      });
      const dispatchedContext = () =>
        publishHandler.createPost.mock.calls[0][1] as ToolExecutionContext;

      it('binds schedules to the approving admin, not the requester the tool runs as', async () => {
        mcpApprovals.findOwned.mockResolvedValue(queued());
        const result = await redeem({
          initiatingPrincipal: principalOf(testId('org-admin')),
        });
        expect(result.success).toBe(true);
        expect(dispatchedContext().userId).toBe(testId('requester'));
        expect(dispatchedContext().scheduleAuthorityPrincipal).toEqual(
          principalOf(testId('org-admin')),
        );
        expect(resolveToolSchedulePrincipal(dispatchedContext())).toEqual(
          principalOf(testId('org-admin')),
        );
      });

      it('binds a super admin reviewer only while they are an active member', async () => {
        mcpApprovals.findOwned.mockResolvedValue(queued());
        const result = await redeem({
          approvalReviewerAuthorized: true,
          initiatingPrincipal: principalOf(testId('member')),
          userId: testId('member'),
        });
        expect(result.success).toBe(true);
        expect(dispatchedContext().scheduleAuthorityPrincipal).toEqual(
          principalOf(testId('member')),
        );
      });

      it('leaves schedules unbound when a super admin who is not a member redeems', async () => {
        mcpApprovals.findOwned.mockResolvedValue(queued());
        const result = await redeem({
          approvalReviewerAuthorized: true,
          initiatingPrincipal: principalOf(testId('outsider')),
          userId: testId('outsider'),
        });
        expect(result.success).toBe(true);
        expect(dispatchedContext().userId).toBe(testId('requester'));
        expect(dispatchedContext().scheduleAuthorityPrincipal).toBeUndefined();
        expect(
          resolveToolSchedulePrincipal(dispatchedContext()),
        ).toBeUndefined();
      });

      it('never falls back to the requester when the reviewer has no captured principal', async () => {
        mcpApprovals.findOwned.mockResolvedValue(queued());
        await redeem({});
        expect(dispatchedContext().scheduleAuthorityPrincipal).toBeUndefined();
        expect(
          resolveToolSchedulePrincipal(dispatchedContext()),
        ).toBeUndefined();
      });

      it('ignores a principal captured for somebody other than the approving reviewer', async () => {
        mcpApprovals.findOwned.mockResolvedValue(queued());
        await redeem({
          initiatingPrincipal: principalOf(testId('requester')),
        });
        expect(dispatchedContext().scheduleAuthorityPrincipal).toBeUndefined();
        expect(
          resolveToolSchedulePrincipal(dispatchedContext()),
        ).toBeUndefined();
      });

      it('keeps the requester as the actor when they redeem their own approval', async () => {
        mcpApprovals.findOwned.mockResolvedValue(queued());
        await redeem({
          initiatingPrincipal: principalOf(testId('requester')),
          userId: testId('requester'),
        });
        expect(dispatchedContext().scheduleAuthorityPrincipal).toBeUndefined();
        expect(resolveToolSchedulePrincipal(dispatchedContext())).toEqual(
          principalOf(testId('requester')),
        );
      });

      it('discards a schedule authority injected by the caller', async () => {
        mcpApprovals.findOwned.mockResolvedValue(queued());
        await redeem({
          initiatingPrincipal: principalOf(testId('org-admin')),
          scheduleAuthorityPrincipal: principalOf(testId('attacker')),
          userId: testId('requester'),
        });
        expect(dispatchedContext().scheduleAuthorityPrincipal).toBeUndefined();
        expect(JSON.stringify(dispatchedContext())).not.toContain(
          testId('attacker'),
        );
      });
    });

    it('lets the requesting member redeem their own approval as themselves', async () => {
      mcpApprovals.findOwned.mockResolvedValue(queued());
      const result = await redeem({ userId: testId('requester') });
      expect(result.success).toBe(true);
      expect(publishHandler.createPost.mock.calls[0][1]).toMatchObject({
        userId: testId('requester'),
      });
    });

    it('rejects a different non-admin member before claiming anything', async () => {
      mcpApprovals.findOwned.mockResolvedValue(queued());
      const result = await redeem({ userId: testId('member') });
      expect(result.success).toBe(false);
      expect(result.error).toContain('does not authorize');
      expect(mcpApprovals.claimExecution).not.toHaveBeenCalled();
      expect(mcpApprovals.attachResult).not.toHaveBeenCalled();
      expect(publishHandler.createPost).not.toHaveBeenCalled();
    });

    it('rejects a user who is not a member of the organization', async () => {
      mcpApprovals.findOwned.mockResolvedValue(queued());
      const result = await redeem({ userId: testId('outsider') });
      expect(result.success).toBe(false);
      expect(mcpApprovals.claimExecution).not.toHaveBeenCalled();
      expect(publishHandler.createPost).not.toHaveBeenCalled();
    });

    it('does not let an API key without the admin scope act as an org admin', async () => {
      mcpApprovals.findOwned.mockResolvedValue(queued());
      const result = await redeem({
        apiKeyContext: { isApiKey: true, scopes: [ApiKeyScope.POSTS_DRAFT] },
      });
      expect(result.success).toBe(false);
      expect(mcpApprovals.claimExecution).not.toHaveBeenCalled();
      expect(publishHandler.createPost).not.toHaveBeenCalled();
    });

    it('rejects when the approval belongs to another organization', async () => {
      mcpApprovals.findOwned.mockRejectedValue(new Error('not found'));
      const result = await redeem();
      expect(result.success).toBe(false);
      expect(mcpApprovals.claimExecution).not.toHaveBeenCalled();
      expect(publishHandler.createPost).not.toHaveBeenCalled();
    });

    it('rejects when the recorded requester is no longer an active member', async () => {
      mcpApprovals.findOwned.mockResolvedValue(
        queued({ userId: testId('former-member') }),
      );
      const result = await redeem();
      expect(result.success).toBe(false);
      expect(result.error).toContain('no longer an active member');
      expect(mcpApprovals.claimExecution).not.toHaveBeenCalled();
      expect(publishHandler.createPost).not.toHaveBeenCalled();
    });

    it('never lets an admin redeem a thread-bound approval', async () => {
      const storedThread = 'requester-thread';
      mcpApprovals.findOwned.mockResolvedValue(
        queued({
          idempotencyKey: buildLogicalWriteKey({
            arguments: { content: 'hello' },
            organizationId: testId('org'),
            userId: testId('requester'),
            threadId: storedThread,
            scope: { brandId: 'brand-1', contextVersion: 1 },
            toolName: 'create_post',
          }),
        }),
      );
      const result = await redeem({ threadId: storedThread });
      expect(result.success).toBe(false);
      expect(mcpApprovals.claimExecution).not.toHaveBeenCalled();
      expect(publishHandler.createPost).not.toHaveBeenCalled();
    });

    it('stays redeemable after an authorization failure, then executes once on retry', async () => {
      mcpApprovals.findOwned.mockResolvedValue(queued());
      const denied = await redeem({ userId: testId('member') });
      expect(denied.success).toBe(false);
      expect(mcpApprovals.claimExecution).not.toHaveBeenCalled();
      expect(mcpApprovals.attachResult).not.toHaveBeenCalled();

      const retried = await redeem();
      expect(retried.success).toBe(true);
      expect(mcpApprovals.claimExecution).toHaveBeenCalledTimes(1);
      expect(publishHandler.createPost).toHaveBeenCalledTimes(1);
    });
  });

  it('does not dispatch when another request already claimed execution', async () => {
    mcpApprovals.claimExecution.mockResolvedValue(false);
    const result = await service.executeTool(
      'create_post',
      { content: 'hello' },
      context({
        confirmationOrigin: 'thread-ui-action',
        hostSupportsApproval: true,
      }),
    );
    expect(result.success).toBe(false);
    expect(publishHandler.createPost).not.toHaveBeenCalled();
    expect(mcpApprovals.attachResult).not.toHaveBeenCalled();
  });

  it('retries persistence with the successful outcome without dispatching again', async () => {
    const outcome = { success: true, creditsUsed: 0, data: { id: 'post-1' } };
    publishHandler.createPost.mockResolvedValue(outcome);
    mcpApprovals.attachResult.mockRejectedValueOnce(
      new Error('Storage unavailable'),
    );

    const result = await service.executeTool(
      'create_post',
      { content: 'hello' },
      context({
        confirmationOrigin: 'thread-ui-action',
        hostSupportsApproval: true,
      }),
    );

    expect(result).toEqual(outcome);
    expect(publishHandler.createPost).toHaveBeenCalledTimes(1);
    expect(mcpApprovals.attachResult).toHaveBeenCalledTimes(2);
    for (const call of mcpApprovals.attachResult.mock.calls) {
      expect(call).toEqual(['apr-1', testId('org'), outcome]);
    }
  });

  it('retains the claim after terminal persistence failure and rejects replay', async () => {
    const outcome = { success: true, creditsUsed: 0, data: { id: 'post-1' } };
    publishHandler.createPost.mockResolvedValue(outcome);
    mcpApprovals.attachResult.mockRejectedValue(
      new Error('Storage unavailable'),
    );
    let claimed = false;
    mcpApprovals.claimExecution.mockImplementation(async () => {
      if (claimed) return false;
      claimed = true;
      return true;
    });
    mcpApprovals.findActiveByIdempotencyKey.mockImplementation(async () =>
      claimed
        ? {
            id: 'apr-1',
            status: 'APPROVED',
            result: null,
            toolName: 'create_post',
          }
        : null,
    );
    const invocationContext = context({
      confirmationOrigin: 'thread-ui-action',
      hostSupportsApproval: true,
    });

    const first = await service.executeTool(
      'create_post',
      { content: 'hello' },
      invocationContext,
    );
    const retry = await service.executeTool(
      'create_post',
      { content: 'hello' },
      invocationContext,
    );

    expect(first.success).toBe(false);
    expect(mcpApprovals.createPending).toHaveBeenCalledTimes(1);
    expect(mcpApprovals.resolve).toHaveBeenCalledTimes(1);
    expect(mcpApprovals.claimExecution).toHaveBeenCalledTimes(2);
    expect(claimed).toBe(true);
    expect(logger.error).toHaveBeenCalledWith(
      `Approved mutation result persistence failed for approval apr-1 in organization ${testId('org')}; outcome reconciliation required`,
      'AgentToolMutationAuthorizationService',
    );
    expect(retry.error).toContain('awaiting outcome reconciliation');
    expect(publishHandler.createPost).toHaveBeenCalledTimes(1);
    expect(mcpApprovals.attachResult).toHaveBeenCalledTimes(2);
    for (const call of mcpApprovals.attachResult.mock.calls) {
      expect(call).toEqual(['apr-1', testId('org'), outcome]);
    }
  });

  it('retries persistence of a thrown handler failure without executing again', async () => {
    publishHandler.createPost.mockRejectedValueOnce(
      new Error('Provider failed'),
    );
    mcpApprovals.attachResult.mockRejectedValueOnce(
      new Error('Storage unavailable'),
    );

    const result = await service.executeTool(
      'create_post',
      { content: 'hello' },
      context({
        confirmationOrigin: 'thread-ui-action',
        hostSupportsApproval: true,
      }),
    );

    expect(result.error).toBe('Provider failed');
    expect(logger.log).not.toHaveBeenCalled();
    expect(publishHandler.createPost).toHaveBeenCalledTimes(1);
    expect(mcpApprovals.attachResult).toHaveBeenCalledTimes(2);
    for (const call of mcpApprovals.attachResult.mock.calls) {
      expect(call).toEqual(['apr-1', testId('org'), result]);
    }
  });

  it('persists a thrown handler failure on the claimed approval', async () => {
    publishHandler.createPost.mockRejectedValueOnce(
      new Error('Provider failed'),
    );
    const result = await service.executeTool(
      'create_post',
      { content: 'hello' },
      context({
        confirmationOrigin: 'thread-ui-action',
        hostSupportsApproval: true,
      }),
    );
    expect(result.success).toBe(false);
    expect(mcpApprovals.attachResult).toHaveBeenCalledWith(
      'apr-1',
      testId('org'),
      { success: false, error: 'Provider failed', creditsUsed: 0 },
    );
  });
});
