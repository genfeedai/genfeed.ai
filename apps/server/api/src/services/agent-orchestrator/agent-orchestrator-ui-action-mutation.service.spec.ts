import type { PostsService } from '@api/collections/posts/services/posts.service';
import { AgentGenerationDecisionService } from '@api/services/agent-orchestrator/agent-generation-decision.service';
import type { ThreadUiActionExecutionParams } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action.types';
import { AgentOrchestratorUiActionMutationService } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action-mutation.service';
import { createAgentTextDraft } from '@api/services/agent-orchestrator/tools/agent-publish-post-actions';
import { buildLogicalWriteKey } from '@genfeedai/actions/server';
import { ApiKeyScope, PostVisibility } from '@genfeedai/contracts';
import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('persisted mutation approvals', () => {
  const args = { count: 3, platforms: ['twitter'], topics: ['Launch'] };
  const sourceActionId = 'mutation-approval:apr-1';
  const params = (): ThreadUiActionExecutionParams => ({
    context: {
      organizationId: 'org-1',
      userId: 'user-1',
      scope: {
        brandId: 'brand-1',
        contextVersion: 2,
        isLegacyFallback: false,
        isVersionExplicit: true,
        organizationId: 'org-1',
        source: 'explicit',
        threadId: 'thread-1',
        userId: 'user-1',
      },
    },
    threadId: 'thread-1',
    model: 'test',
    payload: { approvalId: 'apr-1', sourceActionId },
  });
  const approval = () => ({
    id: 'apr-1',
    organizationId: 'org-1',
    userId: 'user-1',
    arguments: args,
    toolName: 'generate_turbo_content',
    status: 'PENDING',
    isDeleted: false,
    idempotencyKey: buildLogicalWriteKey({
      arguments: args,
      organizationId: 'org-1',
      userId: 'user-1',
      threadId: 'thread-1',
      scope: { brandId: 'brand-1', contextVersion: 2 },
      toolName: 'generate_turbo_content',
    }),
  });
  const card = () => ({
    id: sourceActionId,
    type: 'mutation_approval_card',
    data: {
      approvalId: 'apr-1',
      sourceActionId,
      brandId: 'brand-1',
      scopeVersion: 2,
      status: 'pending',
      summary: 'Generate turbo content',
      items: [],
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
  });
  const approvals = {
    findOwned: vi.fn(),
    resolve: vi.fn(),
    replacePending: vi.fn(),
  };
  const messages = { getMessagesByRoom: vi.fn() };
  const transaction = {
    $queryRaw: vi.fn(),
    agentThread: { findFirst: vi.fn() },
    agentMessage: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  };
  let openTransactions = 0;
  const prisma = {
    $transaction: vi.fn(async (callback) => {
      openTransactions++;
      try {
        return await callback(transaction);
      } finally {
        openTransactions--;
      }
    }),
  };
  const executor = { executeTool: vi.fn() };
  const finalizer = {
    finalizeStructuredAssistantTurn: vi.fn(async (value) => value),
  };
  const publishApproval = { resolve: vi.fn() };
  const service = new AgentOrchestratorUiActionMutationService(
    approvals as never,
    messages as never,
    executor as never,
    finalizer as never,
    prisma as never,
    publishApproval as never,
  );
  beforeEach(() => {
    vi.clearAllMocks();
    openTransactions = 0;
    transaction.$queryRaw.mockResolvedValue([]);
    approvals.findOwned.mockResolvedValue(approval());
    approvals.replacePending
      .mockReset()
      .mockResolvedValue({ ...approval(), id: 'apr-2' });
    messages.getMessagesByRoom.mockResolvedValue([
      { id: 'message-1', role: 'assistant', metadata: { uiActions: [card()] } },
    ]);
    transaction.agentThread.findFirst.mockResolvedValue({
      brandId: 'brand-1',
      contextVersion: 2,
    });
    transaction.agentMessage.findMany.mockImplementation(async () =>
      messages.getMessagesByRoom(),
    );
    transaction.agentMessage.updateMany
      .mockReset()
      .mockResolvedValue({ count: 1 });
    executor.executeTool.mockResolvedValue({
      success: true,
      creditsUsed: 4,
      data: { id: 'batch-1' },
    });
  });
  it('replaces the saved "Waiting for your approval" tool result with the outcome', async () => {
    const waiting = {
      status: 'completed',
      toolName: 'generate_turbo_content',
      result: { summary: 'Waiting for your approval' },
    };
    const unrelated = {
      status: 'completed',
      toolName: 'get_brands',
      result: { summary: 'Waiting for your approval' },
    };
    messages.getMessagesByRoom.mockResolvedValue([
      {
        id: 'message-1',
        role: 'assistant',
        metadata: {
          uiActions: [{ ...card(), title: 'Generate turbo content' }],
        },
        toolCalls: [unrelated, waiting],
      },
    ]);

    await service.execute('confirm_mutation', params());

    expect(transaction.agentMessage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          toolCalls: [
            unrelated,
            { ...waiting, result: { summary: 'Approved and completed' } },
          ],
        }),
      }),
    );
  });
  it('executes stored arguments and consumes the original card', async () => {
    await service.execute('confirm_mutation', params());
    expect(executor.executeTool).toHaveBeenCalledWith(
      'generate_turbo_content',
      args,
      expect.objectContaining({
        approvedApprovalId: 'apr-1',
        threadId: 'thread-1',
        userId: 'user-1',
      }),
    );
    expect(transaction.agentMessage.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'message-1',
        organizationId: 'org-1',
        threadId: 'thread-1',
      }),
      data: expect.objectContaining({
        metadata: expect.objectContaining({
          uiActions: [
            expect.objectContaining({
              ctas: [],
              requiresConfirmation: false,
              data: expect.objectContaining({ status: 'approved' }),
            }),
          ],
        }),
      }),
    });
  });
  it.each(['organizationId', 'userId'] as const)(
    'rejects a different %s',
    async (field) => {
      approvals.findOwned.mockResolvedValue({
        ...approval(),
        [field]: 'other',
      });
      await expect(
        service.execute('confirm_mutation', params()),
      ).rejects.toThrow('does not belong');
      expect(executor.executeTool).not.toHaveBeenCalled();
    },
  );
  it('reports a queued turbo run with its live card and the approval queue instead of claiming completion', async () => {
    executor.executeTool.mockResolvedValueOnce({
      success: true,
      creditsUsed: 4,
      data: { status: 'PENDING', totalCount: 3, turboRunId: 'run-1' },
    });

    await service.execute('confirm_mutation', params());

    const [turn] = finalizer.finalizeStructuredAssistantTurn.mock.calls[0];
    expect(turn.content).toContain('Generating 3 posts');
    expect(turn.content).not.toContain('Approved action completed');
    expect(turn.result.nextActions).toEqual([
      expect.objectContaining({ type: 'mutation_approval_card' }),
      expect.objectContaining({
        completedCount: 0,
        ctas: [
          {
            href: '/publishing/approvals/run-1',
            label: 'Open approval queue',
          },
        ],
        data: { turboRunId: 'run-1' },
        platforms: ['twitter'],
        status: 'queued',
        turboRunCount: 3,
        type: 'turbo_run_result_card',
      }),
    ]);
  });
  it('preserves the stored title through approval and returns the saved draft receipt', async () => {
    const draftArgs = {
      content: 'Review before publishing.',
      title: 'QA draft',
    };
    const saved: Array<{ description: string; label: string }> = [];
    const storedApproval = {
      ...approval(),
      toolName: 'create_post',
      arguments: draftArgs,
      idempotencyKey: buildLogicalWriteKey({
        arguments: draftArgs,
        organizationId: 'org-1',
        userId: 'user-1',
        threadId: 'thread-1',
        scope: { brandId: 'brand-1', contextVersion: 2 },
        toolName: 'create_post',
      }),
    };
    approvals.findOwned.mockResolvedValue(storedApproval);
    executor.executeTool.mockImplementationOnce(
      async (_tool, storedArgs, ctx) =>
        createAgentTextDraft(
          {
            create: async (dto: { description: string; label: string }) => {
              saved.push({ description: dto.description, label: dto.label });
              return { id: 'saved-post-1', label: dto.label };
            },
          } as unknown as PostsService,
          storedArgs,
          ctx,
          PostVisibility.PUBLIC,
        ),
    );

    await service.execute('confirm_mutation', params());

    expect(saved).toEqual([
      { description: 'Review before publishing.', label: 'QA draft' },
    ]);
    const [turn] = finalizer.finalizeStructuredAssistantTurn.mock.calls[0];
    expect(turn.content).toContain(
      '[QA draft](/publishing/posts/saved-post-1)',
    );
    expect(turn.result.data).toMatchObject({
      id: 'saved-post-1',
      brandId: 'brand-1',
      agentContextVersion: 2,
    });
    expect(turn.result.nextActions).toContainEqual(
      expect.objectContaining({
        ctas: [{ href: '/publishing/posts/saved-post-1', label: 'Open draft' }],
      }),
    );
  });

  it('keeps the generic completion for tools that finish inside the approval', async () => {
    await service.execute('confirm_mutation', params());

    const [turn] = finalizer.finalizeStructuredAssistantTurn.mock.calls[0];
    expect(turn.content).toBe('Approved action completed.');
    expect(turn.result.nextActions).toHaveLength(1);
  });
  it('marks the resolved card so the stored reply does not repeat it', async () => {
    await service.execute('confirm_mutation', params());

    const [turn] = finalizer.finalizeStructuredAssistantTurn.mock.calls[0];
    expect(turn.resolvedSourceActionId).toBe(sourceActionId);
  });
  it('shows a plain message when the approved tool throws unexpectedly', async () => {
    executor.executeTool.mockRejectedValueOnce(
      new Error('Invalid `prisma.post.create()` invocation: Argument missing'),
    );

    await expect(
      service.execute('confirm_mutation', params()),
    ).rejects.toThrow();
    expect(
      JSON.stringify(transaction.agentMessage.updateMany.mock.calls),
    ).not.toContain('prisma.post.create');
  });
  it('rejects a different thread', async () => {
    await expect(
      service.execute('confirm_mutation', { ...params(), threadId: 'other' }),
    ).rejects.toThrow('does not belong');
    expect(executor.executeTool).not.toHaveBeenCalled();
  });
  it('rejects client-supplied replacement arguments', async () => {
    const request = params();
    request.payload = { ...request.payload, count: 100 };
    await expect(service.execute('confirm_mutation', request)).rejects.toThrow(
      'only the original',
    );
    expect(executor.executeTool).not.toHaveBeenCalled();
  });
  it.each([
    { brandId: 'other' },
    { scopeVersion: 3 },
    { scopeVersion: undefined },
  ])('rejects stale scope %j', async (mismatch) => {
    const action = card();
    messages.getMessagesByRoom.mockResolvedValue([
      {
        id: 'message-1',
        role: 'assistant',
        metadata: {
          uiActions: [{ ...action, data: { ...action.data, ...mismatch } }],
        },
      },
    ]);
    await expect(service.execute('confirm_mutation', params())).rejects.toThrow(
      'stale',
    );
    expect(executor.executeTool).not.toHaveBeenCalled();
  });
  it('rejects a mismatched card/approval pair', async () => {
    const action = card();
    action.data.approvalId = 'other';
    messages.getMessagesByRoom.mockResolvedValue([
      { id: 'message-1', role: 'assistant', metadata: { uiActions: [action] } },
    ]);
    await expect(service.execute('confirm_mutation', params())).rejects.toThrow(
      'does not match',
    );
  });
  it('rejects an expired intent', async () => {
    const action = card();
    action.data.expiresAt = new Date(0).toISOString();
    messages.getMessagesByRoom.mockResolvedValue([
      { id: 'message-1', role: 'assistant', metadata: { uiActions: [action] } },
    ]);
    await expect(service.execute('confirm_mutation', params())).rejects.toThrow(
      'expired',
    );
    expect(executor.executeTool).not.toHaveBeenCalled();
  });
  it('accepts a fresh scoped intent after a brand context switch while rejecting the old card', async () => {
    const request = params();
    request.context.scope = {
      ...request.context.scope,
      brandId: 'brand-2',
      contextVersion: 3,
    } as NonNullable<typeof request.context.scope>;
    await expect(service.execute('confirm_mutation', request)).rejects.toThrow(
      'stale',
    );
    const next = card();
    next.id = 'mutation-approval:apr-2';
    next.data = {
      ...next.data,
      approvalId: 'apr-2',
      sourceActionId: next.id,
      brandId: 'brand-2',
      scopeVersion: 3,
    };
    request.payload = { approvalId: 'apr-2', sourceActionId: next.id };
    approvals.findOwned.mockResolvedValue({
      ...approval(),
      id: 'apr-2',
      idempotencyKey: buildLogicalWriteKey({
        arguments: args,
        organizationId: 'org-1',
        userId: 'user-1',
        threadId: 'thread-1',
        scope: { brandId: 'brand-2', contextVersion: 3 },
        toolName: 'generate_turbo_content',
      }),
    });
    messages.getMessagesByRoom.mockResolvedValue([
      { id: 'message-2', role: 'assistant', metadata: { uiActions: [next] } },
    ]);
    transaction.agentThread.findFirst.mockResolvedValue({
      brandId: 'brand-2',
      contextVersion: 3,
    });
    await service.execute('confirm_mutation', request);
    expect(executor.executeTool).toHaveBeenCalledTimes(1);
    expect(executor.executeTool).toHaveBeenCalledWith(
      'generate_turbo_content',
      args,
      expect.objectContaining({
        brandId: 'brand-2',
        approvedApprovalId: 'apr-2',
      }),
    );
  });

  it('consumes every persisted copy of the same pending card', async () => {
    messages.getMessagesByRoom.mockResolvedValue(
      ['message-1', 'message-2'].map((id) => ({
        id,
        role: 'assistant',
        metadata: { uiActions: [card()] },
      })),
    );
    await service.execute('confirm_mutation', params());
    expect(transaction.agentMessage.updateMany).toHaveBeenCalledTimes(4);
    expect(
      transaction.agentMessage.updateMany.mock.calls.map(
        (call) => call[0].where.id,
      ),
    ).toEqual(['message-1', 'message-2', 'message-1', 'message-2']);
    expect(executor.executeTool).toHaveBeenCalledTimes(1);
  });

  it('uses one stable terminal message identity on approved retries', async () => {
    await service.execute('confirm_mutation', params());
    approvals.findOwned.mockResolvedValue({
      ...approval(),
      status: 'APPROVED',
    });
    await service.execute('confirm_mutation', params());
    const ids = finalizer.finalizeStructuredAssistantTurn.mock.calls.map(
      (call) => call[0].messageId,
    );
    expect(ids[0]).toEqual(expect.any(String));
    expect(ids[1]).toBe(ids[0]);
  });

  it('declines without invoking the tool', async () => {
    await service.execute('decline_mutation', params());
    expect(approvals.resolve).toHaveBeenCalledWith(
      'apr-1',
      'org-1',
      'decline',
      undefined,
      undefined,
      transaction,
    );
    expect(executor.executeTool).not.toHaveBeenCalled();
  });
  it('cannot approve a declined intent', async () => {
    approvals.findOwned.mockResolvedValue({
      ...approval(),
      status: 'DECLINED',
    });
    await expect(service.execute('confirm_mutation', params())).rejects.toThrow(
      'declined',
    );
    expect(executor.executeTool).not.toHaveBeenCalled();
  });
  it('resumes approved retries through the executor replay gate without resolving twice', async () => {
    approvals.findOwned.mockResolvedValue({
      ...approval(),
      status: 'APPROVED',
    });
    await service.execute('confirm_mutation', params());
    expect(approvals.resolve).not.toHaveBeenCalled();
    expect(executor.executeTool).toHaveBeenCalledTimes(1);
  });
  it('does not execute after losing the atomic approval resolution', async () => {
    approvals.resolve.mockRejectedValueOnce(
      new Error('Approval already resolved'),
    );
    await expect(service.execute('confirm_mutation', params())).rejects.toThrow(
      'already resolved',
    );
    expect(executor.executeTool).not.toHaveBeenCalled();
  });
  it('accepts an already-persisted decline without re-resolving or dispatching', async () => {
    approvals.findOwned.mockResolvedValue({
      ...approval(),
      status: 'DECLINED',
    });
    const action = card();
    action.data.status = 'declined';
    messages.getMessagesByRoom.mockResolvedValue([
      { id: 'message-1', role: 'assistant', metadata: { uiActions: [action] } },
    ]);
    await service.execute('decline_mutation', params());
    expect(approvals.resolve).not.toHaveBeenCalled();
    expect(executor.executeTool).not.toHaveBeenCalled();
  });

  it('retries card persistence using the executor replay instead of resolving again', async () => {
    transaction.agentMessage.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.execute('confirm_mutation', params())).rejects.toThrow(
      'Unable to update',
    );
    approvals.findOwned.mockResolvedValue({
      ...approval(),
      status: 'APPROVED',
    });
    executor.executeTool.mockResolvedValue({
      success: true,
      creditsUsed: 0,
      data: { id: 'batch-1' },
    });
    await service.execute('confirm_mutation', params());
    expect(approvals.resolve).toHaveBeenCalledTimes(1);
    expect(finalizer.finalizeStructuredAssistantTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        result: expect.objectContaining({
          nextActions: [
            expect.objectContaining({
              id: sourceActionId,
              requiresConfirmation: false,
            }),
          ],
        }),
      }),
    );
  });

  it('persists execution failure separately from consent and reports failure', async () => {
    executor.executeTool.mockResolvedValue({
      success: false,
      creditsUsed: 0,
      error: 'Provider unavailable',
    });
    await service.execute('confirm_mutation', params());
    expect(finalizer.finalizeStructuredAssistantTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'Approved action failed: Provider unavailable',
        result: expect.objectContaining({ success: false }),
      }),
    );
    expect(transaction.agentMessage.updateMany).toHaveBeenCalledWith({
      where: expect.anything(),
      data: expect.objectContaining({
        metadata: expect.objectContaining({
          uiActions: [
            expect.objectContaining({
              data: expect.objectContaining({
                status: 'approved',
                executionStatus: 'failed',
              }),
            }),
          ],
        }),
      }),
    });
  });

  it('preserves a generation decision written after loading the mutation proposal', async () => {
    const generation = {
      id: 'generation-1',
      type: 'generation_action_card',
      title: 'Image',
      generationType: 'image',
      data: {
        sourceActionId: 'generation-1',
        brandId: 'brand-1',
        scopeVersion: 2,
        decision: 'pending',
      },
    };
    const original = {
      id: 'message-1',
      role: 'assistant',
      metadata: { uiActions: [card(), generation], note: 'original' },
    };
    let persisted: Record<string, unknown> = structuredClone(original.metadata);
    messages.getMessagesByRoom.mockResolvedValue([structuredClone(original)]);
    transaction.agentMessage.findMany.mockImplementation(async () => [
      { id: original.id, metadata: structuredClone(persisted) },
    ]);
    transaction.agentMessage.update.mockImplementation(async ({ data }) => {
      persisted = data.metadata;
      return { id: original.id };
    });
    transaction.agentMessage.updateMany.mockImplementation(async ({ data }) => {
      persisted = data.metadata;
      return { count: 1 };
    });
    const decisions = new AgentGenerationDecisionService(prisma as never);
    executor.executeTool.mockImplementationOnce(async () => {
      expect(openTransactions).toBe(0);
      await decisions.transition(
        { ...params(), payload: { sourceActionId: generation.id } },
        'declined',
      );
      persisted = {
        ...persisted,
        note: 'fresh metadata',
        unrelated: { retained: true },
      };
      return { success: true, creditsUsed: 4 };
    });
    await service.execute('confirm_mutation', params());
    expect(persisted).toMatchObject({
      note: 'fresh metadata',
      unrelated: { retained: true },
      uiActions: [
        expect.objectContaining({
          id: sourceActionId,
          data: expect.objectContaining({ status: 'approved' }),
        }),
        expect.objectContaining({
          id: generation.id,
          data: expect.objectContaining({ decision: 'declined' }),
        }),
      ],
    });
    expect(transaction.$queryRaw).toHaveBeenCalledTimes(5);
    expect(
      transaction.$queryRaw.mock.calls
        .filter((call) => String(call[0]).includes('pg_advisory'))
        .map((call) => call[1]),
    ).toEqual(
      Array(3).fill(
        JSON.stringify([
          'agent-generation-decision',
          'org-1',
          'user-1',
          'thread-1',
        ]),
      ),
    );
    const rowLocks = transaction.$queryRaw.mock.calls.filter((call) =>
      String(call[0]).includes('FOR UPDATE'),
    );
    expect(rowLocks).toHaveLength(2);
    for (const lock of rowLocks) {
      expect(String(lock[0])).toContain('"isDeleted" = false');
      expect(lock.slice(1)).toEqual(['thread-1', 'org-1', 'user-1']);
    }
    const locks = transaction.$queryRaw.mock.invocationCallOrder;
    const threadReads =
      transaction.agentThread.findFirst.mock.invocationCallOrder;
    const messageReads =
      transaction.agentMessage.findMany.mock.invocationCallOrder;
    expect(locks[0]).toBeLessThan(locks[1]);
    expect(locks[1]).toBeLessThan(threadReads[0]);
    expect(threadReads[0]).toBeLessThan(messageReads[0]);
    expect(messageReads[0]).toBeLessThan(
      approvals.resolve.mock.invocationCallOrder[0],
    );
    expect(threadReads[1]).toBeLessThan(messageReads[1]);
    expect(messageReads[1]).toBeLessThan(
      transaction.agentMessage.updateMany.mock.invocationCallOrder[1],
    );
    expect(transaction.agentMessage.findMany).toHaveBeenLastCalledWith({
      where: {
        threadId: 'thread-1',
        organizationId: 'org-1',
        isDeleted: false,
        role: 'assistant',
      },
      select: { id: true, metadata: true, toolCalls: true },
    });
  });

  it('rejects an unavailable owned active thread before reading or patching messages', async () => {
    transaction.agentThread.findFirst.mockResolvedValue(null);
    await expect(service.execute('decline_mutation', params())).rejects.toThrow(
      'active approval thread',
    );
    expect(transaction.agentThread.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'thread-1',
        organizationId: 'org-1',
        userId: 'user-1',
        isDeleted: false,
        status: 'active',
      },
      select: { brandId: true, contextVersion: true },
    });
    expect(transaction.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      transaction.agentThread.findFirst.mock.invocationCallOrder[0],
    );
    expect(approvals.resolve).not.toHaveBeenCalled();
    expect(executor.executeTool).not.toHaveBeenCalled();
    expect(transaction.agentMessage.findMany).not.toHaveBeenCalled();
    expect(transaction.agentMessage.updateMany).not.toHaveBeenCalled();
    expect(finalizer.finalizeStructuredAssistantTurn).not.toHaveBeenCalled();
  });

  it.each([
    { approvalId: 'other' },
    { sourceActionId: 'other' },
    { scopeVersion: 3 },
    { brandId: 'other' },
  ])('revalidates fresh card identity and scope %j', async (change) => {
    const fresh = card();
    fresh.data = { ...fresh.data, ...change };
    transaction.agentMessage.findMany.mockResolvedValue([
      { id: 'message-1', metadata: { uiActions: [fresh] } },
    ]);
    await expect(
      service.execute('decline_mutation', params()),
    ).rejects.toThrow();
    expect(approvals.resolve).not.toHaveBeenCalled();
    expect(executor.executeTool).not.toHaveBeenCalled();
    expect(transaction.agentMessage.updateMany).not.toHaveBeenCalled();
    expect(finalizer.finalizeStructuredAssistantTurn).not.toHaveBeenCalled();
  });

  it('rejects a thread scope changed since initial proposal validation', async () => {
    transaction.agentThread.findFirst.mockResolvedValue({
      brandId: 'brand-2',
      contextVersion: 3,
    });
    await expect(service.execute('decline_mutation', params())).rejects.toThrow(
      'scope is unavailable',
    );
    expect(approvals.resolve).not.toHaveBeenCalled();
    expect(executor.executeTool).not.toHaveBeenCalled();
    expect(transaction.agentMessage.findMany).not.toHaveBeenCalled();
    expect(transaction.agentMessage.updateMany).not.toHaveBeenCalled();
  });
  it('persists approved consent before dispatch outside transactions', async () => {
    executor.executeTool.mockImplementationOnce(async () => {
      expect(openTransactions).toBe(0);
      expect(transaction.agentMessage.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            metadata: expect.objectContaining({
              uiActions: [
                expect.objectContaining({
                  data: expect.objectContaining({
                    status: 'approved',
                    executionStatus: 'running',
                  }),
                }),
              ],
            }),
          },
        }),
      );
      return { success: true, creditsUsed: 4 };
    });
    await service.execute('confirm_mutation', params());
    expect(approvals.resolve).toHaveBeenCalledWith(
      'apr-1',
      'org-1',
      'approve',
      undefined,
      undefined,
      transaction,
    );
  });
  it.each(['missing', 'expired', 'replaced'])(
    'rejects a fresh %s card before consent or dispatch',
    async (kind) => {
      const fresh = card();
      if (kind === 'expired') fresh.data.expiresAt = new Date(0).toISOString();
      if (kind === 'replaced') fresh.type = 'other';
      transaction.agentMessage.findMany.mockResolvedValue(
        kind === 'missing'
          ? []
          : [{ id: 'message-1', metadata: { uiActions: [fresh] } }],
      );
      await expect(
        service.execute('confirm_mutation', params()),
      ).rejects.toThrow();
      expect(approvals.resolve).not.toHaveBeenCalled();
      expect(executor.executeTool).not.toHaveBeenCalled();
    },
  );
  it('never dispatches when admission persistence fails', async () => {
    transaction.agentMessage.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.execute('confirm_mutation', params()),
    ).rejects.toThrow();
    expect(executor.executeTool).not.toHaveBeenCalled();
  });
  it('never dispatches when admission commit fails', async () => {
    prisma.$transaction.mockImplementationOnce(async (callback) => {
      await callback(transaction);
      throw new Error('commit failed');
    });
    await expect(service.execute('confirm_mutation', params())).rejects.toThrow(
      'commit failed',
    );
    expect(executor.executeTool).not.toHaveBeenCalled();
  });
  it('completes in the original card scope after archive and a scope switch', async () => {
    executor.executeTool.mockImplementationOnce(async () => {
      transaction.agentThread.findFirst.mockResolvedValue({
        brandId: 'brand-2',
        contextVersion: 3,
        status: 'archived',
      });
      return { success: true, creditsUsed: 4 };
    });
    await service.execute('confirm_mutation', params());
    expect(finalizer.finalizeStructuredAssistantTurn).toHaveBeenCalled();
    expect(transaction.agentMessage.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: {
          metadata: expect.objectContaining({
            uiActions: [
              expect.objectContaining({
                data: expect.objectContaining({
                  brandId: 'brand-1',
                  scopeVersion: 2,
                  executionStatus: 'completed',
                }),
              }),
            ],
          }),
        },
      }),
    );
    expect(transaction.agentThread.findFirst).toHaveBeenLastCalledWith({
      where: {
        id: 'thread-1',
        organizationId: 'org-1',
        userId: 'user-1',
        isDeleted: false,
      },
      select: { brandId: true, contextVersion: true },
    });
  });
  it('does not regress a completed card during approved replay', async () => {
    approvals.findOwned.mockResolvedValue({
      ...approval(),
      status: 'APPROVED',
    });
    const fresh = {
      ...card(),
      data: {
        ...card().data,
        status: 'approved',
        executionStatus: 'completed',
      },
    };
    transaction.agentMessage.findMany.mockResolvedValue([
      { id: 'message-1', metadata: { uiActions: [fresh] } },
    ]);
    executor.executeTool.mockImplementationOnce(async () => {
      expect(
        JSON.stringify(transaction.agentMessage.updateMany.mock.calls),
      ).not.toContain('running');
      return { success: true, creditsUsed: 0 };
    });
    await service.execute('confirm_mutation', params());
    expect(approvals.resolve).not.toHaveBeenCalled();
  });
  it.each([
    ['confirm_mutation', 'declined'],
    ['decline_mutation', 'approved'],
  ] as const)(
    'rejects fresh opposite consent for %s',
    async (action, status) => {
      const fresh = card();
      fresh.data.status = status;
      transaction.agentMessage.findMany.mockResolvedValue([
        { id: 'message-1', metadata: { uiActions: [fresh] } },
      ]);
      await expect(service.execute(action, params())).rejects.toThrow(
        'opposite consent',
      );
      expect(approvals.resolve).not.toHaveBeenCalled();
      expect(executor.executeTool).not.toHaveBeenCalled();
    },
  );
  const publishingCases = [
    {
      toolName: 'schedule_post',
      arguments: { postId: 'post-1' },
      scope: ApiKeyScope.POSTS_SCHEDULE,
    },
    {
      toolName: 'create_post',
      arguments: { confirmed: false },
      scope: ApiKeyScope.POSTS_DRAFT,
    },
    {
      toolName: 'create_post',
      arguments: { confirmed: true, scheduledAt: '2030-01-01T00:00:00.000Z' },
      scope: ApiKeyScope.POSTS_SCHEDULE,
    },
    {
      toolName: 'create_post',
      arguments: { confirmed: true },
      scope: ApiKeyScope.POSTS_PUBLISH,
    },
  ];
  function publishingApproval(
    toolName: string,
    storedArgs: Record<string, unknown>,
  ) {
    approvals.findOwned.mockResolvedValue({
      ...approval(),
      toolName,
      arguments: storedArgs,
      idempotencyKey: buildLogicalWriteKey({
        arguments: storedArgs,
        organizationId: 'org-1',
        userId: 'user-1',
        threadId: 'thread-1',
        scope: { brandId: 'brand-1', contextVersion: 2 },
        toolName,
      }),
    });
  }
  it.each(publishingCases)(
    'rejects approve-only key before admission for $toolName $arguments',
    async (testCase) => {
      publishingApproval(testCase.toolName, testCase.arguments);
      const request = params();
      request.context.apiKeyContext = {
        isApiKey: true,
        scopes: [ApiKeyScope.POSTS_APPROVE],
      };
      await expect(
        service.execute('confirm_mutation', request),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(approvals.resolve).not.toHaveBeenCalled();
      expect(transaction.agentMessage.updateMany).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(executor.executeTool).not.toHaveBeenCalled();
    },
  );
  it.each(publishingCases)(
    'allows execution-scoped key and sessions for $toolName $arguments',
    async (testCase) => {
      publishingApproval(testCase.toolName, testCase.arguments);
      const request = params();
      request.context.apiKeyContext = {
        isApiKey: true,
        scopes: [ApiKeyScope.POSTS_APPROVE, testCase.scope],
      };
      await service.execute('confirm_mutation', request);
      await service.execute('confirm_mutation', params());
      expect(executor.executeTool).toHaveBeenCalledTimes(2);
    },
  );
  it('allows an approve-only key to decline publishing without execution capability', async () => {
    publishingApproval('schedule_post', { postId: 'post-1' });
    const request = params();
    request.context.apiKeyContext = {
      isApiKey: true,
      scopes: [ApiKeyScope.POSTS_APPROVE],
    };
    await service.execute('decline_mutation', request);
    expect(approvals.resolve).toHaveBeenCalled();
    expect(executor.executeTool).not.toHaveBeenCalled();
  });
  it.each([
    new Error('Provider rejected'),
    new Error(''),
    { reason: 'rejected' },
  ])(
    'settles thrown execution and rethrows the exact rejection %j',
    async (rejection) => {
      executor.executeTool.mockImplementationOnce(async () => {
        expect(openTransactions).toBe(0);
        transaction.agentThread.findFirst.mockResolvedValue({
          brandId: 'brand-2',
          contextVersion: 3,
          status: 'archived',
        });
        throw rejection;
      });
      await expect(service.execute('confirm_mutation', params())).rejects.toBe(
        rejection,
      );
      expect(transaction.agentMessage.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: {
            metadata: expect.objectContaining({
              uiActions: [
                expect.objectContaining({
                  data: expect.objectContaining({
                    status: 'approved',
                    executionStatus: 'failed',
                    scopeVersion: 2,
                    brandId: 'brand-1',
                    error:
                      rejection instanceof Error
                        ? rejection.message
                        : 'Approved action execution failed.',
                  }),
                }),
              ],
            }),
          },
        }),
      );
      expect(finalizer.finalizeStructuredAssistantTurn).not.toHaveBeenCalled();
    },
  );
  it('surfaces settlement failure instead of claiming a thrown execution was settled', async () => {
    executor.executeTool.mockRejectedValueOnce(new Error('dispatch failed'));
    transaction.agentMessage.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    await expect(service.execute('confirm_mutation', params())).rejects.toThrow(
      'Unable to update',
    );
    expect(finalizer.finalizeStructuredAssistantTurn).not.toHaveBeenCalled();
  });
  it('preserves terminal error at admission and clears it after successful replay with exact credits', async () => {
    approvals.findOwned.mockResolvedValue({
      ...approval(),
      status: 'APPROVED',
    });
    const fresh = {
      ...card(),
      data: {
        ...card().data,
        status: 'approved',
        executionStatus: 'failed',
        error: 'old failure',
      },
    };
    transaction.agentMessage.findMany.mockResolvedValue([
      { id: 'message-1', metadata: { uiActions: [fresh], unrelated: true } },
    ]);
    executor.executeTool.mockImplementationOnce(async () => {
      expect(transaction.agentMessage.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: {
            metadata: expect.objectContaining({
              uiActions: [
                expect.objectContaining({
                  data: expect.objectContaining({
                    executionStatus: 'failed',
                    error: 'old failure',
                  }),
                }),
              ],
            }),
          },
        }),
      );
      return { success: true, creditsUsed: 7 };
    });
    await service.execute('confirm_mutation', params());
    const last = transaction.agentMessage.updateMany.mock.calls.at(-1)?.[0];
    expect(last.data.metadata.uiActions[0].data).not.toHaveProperty('error');
    expect(last.data.metadata).toMatchObject({
      unrelated: true,
      uiActions: [
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'approved',
            executionStatus: 'completed',
          }),
        }),
      ],
    });
    expect(finalizer.finalizeStructuredAssistantTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        result: expect.objectContaining({ success: true, creditsUsed: 7 }),
      }),
    );
    expect(approvals.resolve).not.toHaveBeenCalled();
  });
  it('replaces all expired copies atomically with fresh consent and never executes a tool', async () => {
    const old = card();
    old.data.expiresAt = new Date(0).toISOString();
    messages.getMessagesByRoom.mockResolvedValue([
      {
        id: 'message-1',
        role: 'assistant',
        metadata: { uiActions: [old], unrelated: true },
      },
      { id: 'message-2', role: 'assistant', metadata: { uiActions: [old] } },
    ]);
    await service.execute('reprepare_mutation', params());
    expect(approvals.replacePending).toHaveBeenCalledWith(
      approval(),
      transaction,
    );
    expect(executor.executeTool).not.toHaveBeenCalled();
    expect(approvals.resolve).not.toHaveBeenCalled();
    expect(transaction.agentMessage.updateMany).toHaveBeenCalledTimes(2);
    const updates = transaction.agentMessage.updateMany.mock.calls;
    const fresh = updates[0][0].data.metadata.uiActions[0];
    expect(fresh).toMatchObject({
      id: 'mutation-approval:apr-2',
      requiresConfirmation: true,
      data: {
        approvalId: 'apr-2',
        sourceActionId: 'mutation-approval:apr-2',
        status: 'pending',
        brandId: 'brand-1',
        scopeVersion: 2,
      },
      ctas: [
        expect.objectContaining({ action: 'confirm_mutation' }),
        expect.objectContaining({ action: 'decline_mutation' }),
      ],
    });
    expect(Date.parse(fresh.data.expiresAt)).toBeGreaterThan(Date.now());
    expect(updates[0][0].data.metadata.unrelated).toBe(true);
    expect(updates[1][0].data.metadata.uiActions[0]).toEqual(fresh);
    expect(finalizer.finalizeStructuredAssistantTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        toolCalls: [],
        result: { success: true, creditsUsed: 0, nextActions: [fresh] },
      }),
    );
  });
  it('says again what a refreshed publishing run card approves', async () => {
    const runArgs = { workflowId: 'wf-1' };
    const run = {
      ...approval(),
      arguments: runArgs,
      toolName: 'execute_workflow',
      idempotencyKey: buildLogicalWriteKey({
        arguments: runArgs,
        organizationId: 'org-1',
        userId: 'user-1',
        threadId: 'thread-1',
        scope: { brandId: 'brand-1', contextVersion: 2 },
        toolName: 'execute_workflow',
      }),
    };
    approvals.findOwned.mockResolvedValue(run);
    approvals.replacePending.mockResolvedValue({ ...run, id: 'apr-2' });
    publishApproval.resolve.mockResolvedValue({
      run: {
        areDestinationsKnown: true,
        destinations: [{ brandId: 'brand-1', platform: 'linkedin' }],
        isPublishing: true,
        workflowName: 'Launch',
      },
      workflowFingerprint: 'graph-1',
    });
    const old = card();
    old.data.expiresAt = new Date(0).toISOString();
    messages.getMessagesByRoom.mockResolvedValue([
      { id: 'message-1', role: 'assistant', metadata: { uiActions: [old] } },
    ]);

    await service.execute('reprepare_mutation', params());

    const [fresh] =
      transaction.agentMessage.updateMany.mock.calls[0][0].data.metadata
        .uiActions;
    expect(fresh.data.publishNotice).toBe(
      'Runs the workflow "Launch", which publishes to LinkedIn.',
    );
  });
  it('can repair an expired duplicate even when another copy has a newer deadline', async () => {
    const old = card();
    old.data.expiresAt = new Date(0).toISOString();
    messages.getMessagesByRoom.mockResolvedValue([
      { id: 'message-1', role: 'assistant', metadata: { uiActions: [old] } },
      { id: 'message-2', role: 'assistant', metadata: { uiActions: [card()] } },
    ]);
    await service.execute('reprepare_mutation', params());
    expect(approvals.replacePending).toHaveBeenCalledTimes(1);
    expect(executor.executeTool).not.toHaveBeenCalled();
  });
  it.each(['APPROVED', 'DECLINED'])(
    'does not rearm %s consent',
    async (status) => {
      approvals.findOwned.mockResolvedValue({ ...approval(), status });
      await expect(
        service.execute('reprepare_mutation', params()),
      ).rejects.toThrow('already resolved');
      expect(approvals.replacePending).not.toHaveBeenCalled();
      expect(executor.executeTool).not.toHaveBeenCalled();
    },
  );
  it('does not refresh a still-valid preview', async () => {
    await expect(
      service.execute('reprepare_mutation', params()),
    ).rejects.toThrow('has not expired');
    expect(approvals.replacePending).not.toHaveBeenCalled();
  });
  it('rechecks live scope before replacing consent', async () => {
    const old = card();
    old.data.expiresAt = new Date(0).toISOString();
    messages.getMessagesByRoom.mockResolvedValue([
      { id: 'message-1', role: 'assistant', metadata: { uiActions: [old] } },
    ]);
    transaction.agentThread.findFirst.mockResolvedValue({
      brandId: 'brand-2',
      contextVersion: 3,
    });
    await expect(
      service.execute('reprepare_mutation', params()),
    ).rejects.toThrow('unavailable');
    expect(approvals.replacePending).not.toHaveBeenCalled();
    expect(executor.executeTool).not.toHaveBeenCalled();
  });
  it('does not publish a renewal when consent or the card update races', async () => {
    const old = card();
    old.data.expiresAt = new Date(0).toISOString();
    messages.getMessagesByRoom.mockResolvedValue([
      { id: 'message-1', role: 'assistant', metadata: { uiActions: [old] } },
    ]);
    approvals.replacePending.mockRejectedValueOnce(
      new Error('Approval already resolved'),
    );
    await expect(
      service.execute('reprepare_mutation', params()),
    ).rejects.toThrow('already resolved');
    expect(transaction.agentMessage.updateMany).not.toHaveBeenCalled();
    transaction.agentMessage.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.execute('reprepare_mutation', params()),
    ).rejects.toThrow('Unable to update');
    expect(finalizer.finalizeStructuredAssistantTurn).not.toHaveBeenCalled();
    expect(executor.executeTool).not.toHaveBeenCalled();
  });
});
