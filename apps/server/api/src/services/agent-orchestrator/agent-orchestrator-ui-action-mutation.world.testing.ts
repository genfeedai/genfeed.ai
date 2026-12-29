import { AgentArtifactReferenceService } from '@api/agent-artifacts/agent-artifact-reference.service';
import { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import { createCreditsWorld } from '@api/collections/credits/services/credits.world.testing';
import { McpApprovalsService } from '@api/collections/mcp-approvals/services/mcp-approvals.service';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { AgentCompletionCardBuilderService } from '@api/services/agent-orchestrator/agent-completion-card-builder.service';
import type { ThreadUiActionExecutionParams } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action.types';
import { AgentOrchestratorUiActionFinalizerService } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action-finalizer.service';
import { AgentOrchestratorUiActionMutationService } from '@api/services/agent-orchestrator/agent-orchestrator-ui-action-mutation.service';
import { AgentThreadEventRecorderService } from '@api/services/agent-orchestrator/agent-thread-event-recorder.service';
import type { AgentPublishApprovalService } from '@api/services/agent-orchestrator/tools/agent-publish-approval.service';
import type { AgentToolExecutorService } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { buildLogicalWriteKey } from '@genfeedai/actions/server';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';

export const ORG = 'org-1';
export const USER = 'user-1';
export const THREAD = 'thread-1';
export const SOURCE = 'mutation-approval:apr-1';
export const TURBO_ARGS = {
  count: 3,
  platforms: ['twitter'],
  topics: ['Launch'],
};

const inAMinute = () => new Date(Date.now() + 60_000).toISOString();

const approvalKey = (
  toolName: string,
  args: Row,
  brandId = 'brand-1',
  contextVersion = 2,
) =>
  buildLogicalWriteKey({
    arguments: args,
    organizationId: ORG,
    userId: USER,
    threadId: THREAD,
    scope: { brandId, contextVersion },
    toolName,
  });

/** A saved proposal card, as the turn that asked for approval stored it. */
export const proposalCard = (approvalId = 'apr-1', data: Row = {}) => ({
  id: `mutation-approval:${approvalId}`,
  type: 'mutation_approval_card',
  data: {
    approvalId,
    sourceActionId: `mutation-approval:${approvalId}`,
    brandId: 'brand-1',
    scopeVersion: 2,
    status: 'pending',
    summary: 'Generate turbo content',
    items: [],
    expiresAt: inAMinute(),
    ...data,
  },
});

/** What the user's click sends. */
export const click = (approvalId = 'apr-1'): ThreadUiActionExecutionParams => ({
  context: {
    organizationId: ORG,
    userId: USER,
    scope: {
      brandId: 'brand-1',
      contextVersion: 2,
      isLegacyFallback: false,
      isVersionExplicit: true,
      organizationId: ORG,
      source: 'explicit',
      threadId: THREAD,
      userId: USER,
    },
  },
  threadId: THREAD,
  model: 'test',
  payload: { approvalId, sourceActionId: `mutation-approval:${approvalId}` },
});

/**
 * Approving a proposed action on the real approval, message and reply services
 * over in-memory tables. The tool that runs and the publishing assessment of a
 * workflow are faked; both record what they were asked.
 */
export function createApprovalWorld() {
  const tables = createInMemoryTables({
    unique: { agentMessage: { columns: ['id'] } },
  });
  /** The advisory and row locks taken, oldest first. */
  const locks: { sql: string; values: unknown[] }[] = [];
  const database = {
    /** Runs before each query, as `agentMessage.updateMany`; throw to fail it. */
    onQuery: (_statement: string): void => {},
    /** Runs before a transaction, as another request would. */
    onTransaction: (): void => {},
    /** Set to lose the next commit. */
    isCommitLost: false,
  };
  const client = createInMemoryPrisma(tables, {
    methods: {
      $queryRaw: async (sql: TemplateStringsArray, ...values: unknown[]) => {
        locks.push({ sql: sql.join('?'), values });
        return [];
      },
    },
    onQuery: (statement) => database.onQuery(statement),
  }) as Row & {
    $transaction: (work: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
  };
  const prisma = new Proxy(client, {
    get: (known, name: string) =>
      name === '$transaction'
        ? async (work: (tx: unknown) => Promise<unknown>) => {
            database.onTransaction();
            return known.$transaction(async (tx) => {
              const result = await work(tx);
              if (database.isCommitLost) {
                database.isCommitLost = false;
                throw new Error('commit failed');
              }
              return result;
            });
          }
        : known[name],
  }) as unknown as PrismaService;
  const logger = createMockLogger();

  /** The tools run, with what they were given. */
  const runs: { toolName: string; args: Row; context: Row }[] = [];
  const executor = {
    run: async (_args: Row, _context: Row): Promise<AgentToolResult> => ({
      success: true,
      creditsUsed: 4,
      data: { id: 'batch-1' },
    }),
  };
  /** What a workflow run would publish. */
  const publishing = { notice: null as Row | null };

  const messages = new AgentMessagesService(
    prisma,
    logger,
    new AgentArtifactReferenceService(prisma, logger),
  );
  const service = new AgentOrchestratorUiActionMutationService(
    new McpApprovalsService(prisma, logger, {} as ActivityRecorderService),
    messages,
    {
      executeTool: async (toolName: string, args: Row, context: Row) => {
        runs.push({ toolName, args, context });
        return executor.run(args, context);
      },
    } as unknown as AgentToolExecutorService,
    new AgentOrchestratorUiActionFinalizerService(
      messages,
      createCreditsWorld().service,
      new AgentCompletionCardBuilderService(),
      new AgentThreadEventRecorderService(),
    ),
    prisma,
    {
      resolve: async () => publishing.notice,
    } as unknown as AgentPublishApprovalService,
  );

  const thread = tables.insert('agentThread', {
    brandId: 'brand-1',
    contextVersion: 2,
    id: THREAD,
    isDeleted: false,
    organizationId: ORG,
    status: 'active',
    userId: USER,
  });
  const approval = tables.insert('mcpApproval', {
    arguments: TURBO_ARGS,
    id: 'apr-1',
    idempotencyKey: approvalKey('generate_turbo_content', TURBO_ARGS),
    isDeleted: false,
    organizationId: ORG,
    status: 'PENDING',
    toolName: 'generate_turbo_content',
    userId: USER,
  });
  const addMessage = (id: string, uiActions: unknown[], columns: Row = {}) =>
    tables.insert('agentMessage', {
      id,
      isDeleted: false,
      metadata: { uiActions },
      organizationId: ORG,
      role: 'assistant',
      threadId: THREAD,
      ...columns,
    });
  const proposal = addMessage('message-1', [proposalCard()]);

  return {
    addMessage,
    approval,
    database,
    executor,
    locks,
    prisma,
    proposal,
    publishing,
    runs,
    service,
    thread,
    /** Makes the stored approval one for another tool call. */
    propose: (
      toolName: string,
      args: Row,
      brandId = 'brand-1',
      contextVersion = 2,
    ) => {
      Object.assign(approval, {
        arguments: args,
        idempotencyKey: approvalKey(toolName, args, brandId, contextVersion),
        toolName,
      });
    },
    approvals: () => tables.table('mcpApproval'),
    /** The cards a stored message shows now. */
    cards: (messageId = 'message-1') => {
      const row = tables
        .table('agentMessage')
        .find((message) => message.id === messageId);
      const metadata = row?.metadata as
        | { uiActions: ReturnType<typeof proposalCard>[] }
        | undefined;
      return metadata?.uiActions ?? [];
    },
    /** The replies written after the click. */
    replies: () =>
      tables
        .table('agentMessage')
        .filter((message) => !String(message.id).startsWith('message-')),
  };
}

export type ApprovalWorld = ReturnType<typeof createApprovalWorld>;
