import { randomUUID } from 'node:crypto';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { McpApprovalsService } from '@api/collections/mcp-approvals/services/mcp-approvals.service';
import type { ThreadUiActionExecutionParams } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action.types';
import { AgentOrchestratorUiActionMutationService } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action-mutation.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { buildLogicalWriteKey } from '@genfeedai/actions/server';
import { AgentThreadMode } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { ConfigService as EnvironmentConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

describe('atomic agent mutation admission with PostgreSQL', () => {
  let prisma: PrismaService;
  const userId = randomUUID();
  const organizationId = randomUUID();
  const threadId = randomUUID();
  let approvals: McpApprovalsService;

  beforeAll(async () => {
    const databaseUrl = new EnvironmentConfigService().get<string>(
      'DATABASE_URL',
    );
    const url = new URL(databaseUrl ?? '');
    if (
      !['localhost', '127.0.0.1'].includes(url.hostname) ||
      !url.pathname.includes('test')
    ) {
      throw new Error(
        'Mutation admission integration requires an explicit local test database.',
      );
    }
    prisma = new PrismaService(
      asConfigService({
        get: (key: string) =>
          key === 'DATABASE_URL' ? databaseUrl : undefined,
        mediaUrlConfig: { cdnUrl: 'https://example.test' },
      }),
    );
    await prisma.$connect();
    await prisma.user.create({ data: { id: userId, handle: userId } });
    await prisma.organization.create({
      data: {
        id: organizationId,
        userId,
        label: 'Admission test',
        slug: organizationId,
      },
    });
    await prisma.agentThread.create({
      data: { id: threadId, userId, organizationId },
    });
    approvals = new McpApprovalsService(prisma, {} as never, {} as never);
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.agentMessage.deleteMany({ where: { organizationId } });
    await prisma.mcpApproval.deleteMany({ where: { organizationId } });
    await prisma.agentThread.deleteMany({ where: { organizationId } });
    await prisma.setting.deleteMany({ where: { userId } });
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('rolls back real consent when card persistence fails and never dispatches', async () => {
    const scope = {
      organizationId,
      userId,
      threadId,
      contextVersion: 1,
      isLegacyFallback: false,
      isVersionExplicit: true,
      source: 'explicit' as const,
    };
    const args = { count: 1, platforms: ['twitter'], topics: ['Test'] };
    const approval = await prisma.mcpApproval.create({
      data: {
        organizationId,
        userId,
        toolName: 'generate_turbo_content',
        arguments: args,
        idempotencyKey: buildLogicalWriteKey({
          organizationId,
          userId,
          threadId,
          scope,
          arguments: args,
          toolName: 'generate_turbo_content',
        }),
      },
    });
    const sourceActionId = `mutation-approval:${approval.id}`;
    const card = {
      id: sourceActionId,
      type: 'mutation_approval_card',
      data: {
        approvalId: approval.id,
        sourceActionId,
        scopeVersion: 1,
        status: 'pending',
        summary: 'Generate 1 post',
        brandId: null,
        items: [],
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    };
    const message = await prisma.agentMessage.create({
      data: {
        organizationId,
        threadId,
        role: 'assistant',
        metadata: { uiActions: [card] },
      },
    });
    const messages = {
      getMessagesByRoom: vi.fn().mockResolvedValue([message]),
    };
    const executor = {
      executeTool: vi.fn().mockResolvedValue({ success: true, creditsUsed: 1 }),
    };
    const resolve = vi.spyOn(approvals, 'resolve');
    resolve.mockImplementation(async (...args) => {
      const resolved = await McpApprovalsService.prototype.resolve.apply(
        approvals,
        args,
      );
      const transaction = args[5];
      if (transaction) {
        await transaction.agentMessage.deleteMany({
          where: { id: message.id, organizationId },
        });
      } else {
        await prisma.agentMessage.deleteMany({
          where: { id: message.id, organizationId },
        });
      }
      return resolved;
    });
    const service = new AgentOrchestratorUiActionMutationService(
      approvals,
      messages as never,
      executor as never,
      { finalizeStructuredAssistantTurn: vi.fn() } as never,
      prisma,
      { resolve: async () => null } as never,
    );
    const params: ThreadUiActionExecutionParams = {
      threadId,
      model: 'test',
      context: { organizationId, userId, scope },
      payload: { approvalId: approval.id, sourceActionId },
    };
    await expect(service.execute('confirm_mutation', params)).rejects.toThrow();
    expect(executor.executeTool).not.toHaveBeenCalled();
    expect(
      await prisma.mcpApproval.findFirst({
        where: { id: approval.id, organizationId, isDeleted: false },
      }),
    ).toMatchObject({ status: 'PENDING', resolvedAt: null });
    expect(
      await prisma.agentMessage.findFirst({
        where: { id: message.id, organizationId, isDeleted: false },
      }),
    ).toMatchObject({ metadata: { uiActions: [card] } });
    resolve.mockRestore();
  });

  it('reads the saved agent mode for new threads: Manual when absent, otherwise the setting', async () => {
    const service = new AgentThreadsService(prisma, {} as never, {} as never);
    await prisma.setting.deleteMany({ where: { userId } });
    expect(await service.resolveSavedMode(userId)).toBe(AgentThreadMode.MANUAL);
    await prisma.setting.create({ data: { userId, agentMode: 'plan' } });
    expect(await service.resolveSavedMode(userId)).toBe(AgentThreadMode.PLAN);
  });

  it('releases admission locks before the provider and completes after a real archive and scope switch', async () => {
    const scope = {
      organizationId,
      userId,
      threadId,
      contextVersion: 1,
      isLegacyFallback: false,
      isVersionExplicit: true,
      source: 'explicit' as const,
    };
    const args = { count: 1, platforms: ['twitter'], topics: ['Archive test'] };
    const approval = await prisma.mcpApproval.create({
      data: {
        organizationId,
        userId,
        toolName: 'generate_turbo_content',
        arguments: args,
        idempotencyKey: buildLogicalWriteKey({
          organizationId,
          userId,
          threadId,
          scope,
          arguments: args,
          toolName: 'generate_turbo_content',
        }),
      },
    });
    const sourceActionId = `mutation-approval:${approval.id}`;
    const card = {
      id: sourceActionId,
      type: 'mutation_approval_card',
      data: {
        approvalId: approval.id,
        sourceActionId,
        scopeVersion: 1,
        status: 'pending',
        summary: 'Generate 1 post',
        brandId: null,
        items: [],
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    };
    const message = await prisma.agentMessage.create({
      data: {
        organizationId,
        threadId,
        role: 'assistant',
        metadata: { uiActions: [card], unrelated: 'retained' },
      },
    });
    const executor = {
      executeTool: vi.fn(async () => {
        expect(
          await prisma.mcpApproval.findFirst({
            where: { id: approval.id, organizationId, isDeleted: false },
          }),
        ).toMatchObject({ status: 'APPROVED' });
        expect(
          await prisma.agentMessage.findFirst({
            where: { id: message.id, organizationId, isDeleted: false },
          }),
        ).toMatchObject({
          metadata: {
            uiActions: [
              expect.objectContaining({
                data: expect.objectContaining({
                  status: 'approved',
                  executionStatus: 'running',
                }),
              }),
            ],
          },
        });
        await prisma.agentThread.updateMany({
          where: { id: threadId, organizationId, userId, isDeleted: false },
          data: { status: 'archived', contextVersion: 2 },
        });
        return { success: true, creditsUsed: 1 };
      }),
    };
    const finalizer = {
      finalizeStructuredAssistantTurn: vi.fn(async (value) => value),
    };
    const service = new AgentOrchestratorUiActionMutationService(
      approvals,
      { getMessagesByRoom: vi.fn().mockResolvedValue([message]) } as never,
      executor as never,
      finalizer as never,
      prisma,
      { resolve: async () => null } as never,
    );
    await service.execute('confirm_mutation', {
      threadId,
      model: 'test',
      context: { organizationId, userId, scope },
      payload: { approvalId: approval.id, sourceActionId },
    });
    expect(executor.executeTool).toHaveBeenCalledOnce();
    expect(finalizer.finalizeStructuredAssistantTurn).toHaveBeenCalled();
    expect(
      await prisma.agentMessage.findFirst({
        where: { id: message.id, organizationId, isDeleted: false },
      }),
    ).toMatchObject({
      metadata: {
        unrelated: 'retained',
        uiActions: [
          expect.objectContaining({
            data: expect.objectContaining({
              status: 'approved',
              executionStatus: 'completed',
              scopeVersion: 1,
            }),
          }),
        ],
      },
    });
  });
  it('settles a rejected provider in the original scope after archive without inventing a final result', async () => {
    await prisma.agentThread.updateMany({
      where: { id: threadId, organizationId, userId, isDeleted: false },
      data: { status: 'active', contextVersion: 1 },
    });
    const scope = {
      organizationId,
      userId,
      threadId,
      contextVersion: 1,
      isLegacyFallback: false,
      isVersionExplicit: true,
      source: 'explicit' as const,
    };
    const args = {
      count: 1,
      platforms: ['twitter'],
      topics: ['Rejected provider'],
    };
    const approval = await prisma.mcpApproval.create({
      data: {
        organizationId,
        userId,
        toolName: 'generate_turbo_content',
        arguments: args,
        idempotencyKey: buildLogicalWriteKey({
          organizationId,
          userId,
          threadId,
          scope,
          arguments: args,
          toolName: 'generate_turbo_content',
        }),
      },
    });
    const sourceActionId = `mutation-approval:${approval.id}`;
    const card = {
      id: sourceActionId,
      type: 'mutation_approval_card',
      data: {
        approvalId: approval.id,
        sourceActionId,
        scopeVersion: 1,
        status: 'pending',
        summary: 'Generate 1 post',
        brandId: null,
        items: [],
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    };
    const message = await prisma.agentMessage.create({
      data: {
        organizationId,
        threadId,
        role: 'assistant',
        metadata: { uiActions: [card], unrelated: 'retained' },
      },
    });
    const rejection = new Error('Provider rejected after admission');
    const executor = {
      executeTool: vi.fn(async () => {
        await prisma.agentThread.updateMany({
          where: { id: threadId, organizationId, userId, isDeleted: false },
          data: { status: 'archived', contextVersion: 2 },
        });
        throw rejection;
      }),
    };
    const finalizer = { finalizeStructuredAssistantTurn: vi.fn() };
    const service = new AgentOrchestratorUiActionMutationService(
      approvals,
      { getMessagesByRoom: vi.fn().mockResolvedValue([message]) } as never,
      executor as never,
      finalizer as never,
      prisma,
      { resolve: async () => null } as never,
    );
    await expect(
      service.execute('confirm_mutation', {
        threadId,
        model: 'test',
        context: { organizationId, userId, scope },
        payload: { approvalId: approval.id, sourceActionId },
      }),
    ).rejects.toBe(rejection);
    expect(finalizer.finalizeStructuredAssistantTurn).not.toHaveBeenCalled();
    expect(
      await prisma.mcpApproval.findFirst({
        where: { id: approval.id, organizationId, isDeleted: false },
      }),
    ).toMatchObject({ status: 'APPROVED', result: null });
    expect(
      await prisma.agentMessage.findFirst({
        where: { id: message.id, organizationId, isDeleted: false },
      }),
    ).toMatchObject({
      metadata: {
        unrelated: 'retained',
        uiActions: [
          expect.objectContaining({
            data: expect.objectContaining({
              status: 'approved',
              executionStatus: 'failed',
              scopeVersion: 1,
              error: rejection.message,
            }),
          }),
        ],
      },
    });
  });
});
