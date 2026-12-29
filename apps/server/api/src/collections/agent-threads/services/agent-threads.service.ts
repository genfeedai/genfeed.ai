import { randomUUID } from 'node:crypto';
import type { AgentMessageDocument } from '@api/collections/agent-messages/schemas/agent-message.schema';
import { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import type { AgentThreadListFilters } from '@api/collections/agent-threads/interfaces/agent-thread-list-filters.interface';
import type { AgentRoomDocument } from '@api/collections/agent-threads/schemas/agent-thread.schema';
import {
  readHeldLocalTurns,
  resolveLatestRun,
} from '@api/collections/agent-threads/utils/agent-local-run.util';
import {
  AGENT_THREAD_EXTERNAL_RUNTIME_CONFIG_KEY,
  buildExternalTurnMessageId,
  buildExternalTurnReply,
  readAgentThreadExternalRuntime,
  toExternalToolCallMetadata,
} from '@api/collections/agent-threads/utils/agent-thread-external-runtime.util';
import {
  readAgentRunCandidateThreadIds,
  readLatestThreadExecutions,
  readThreadAssetCandidates,
  readThreadListSnapshots,
  type ThreadAssetCandidates,
} from '@api/collections/agent-threads/utils/agent-thread-list-reads.util';
import {
  AGENT_THREAD_MODEL_CHOICES_CONFIG_KEY,
  readAgentThreadModelChoices,
} from '@api/collections/agent-threads/utils/agent-thread-model-choices.util';
import {
  AGENT_RUN_STOPPED_STATES,
  readStringField,
  resolveRunState,
  type WorkflowExecutionRecord,
} from '@api/collections/agent-threads/utils/agent-thread-run-state.util';
import { assertThreadMemoriesOwned } from '@api/collections/agent-threads/utils/assert-thread-memories-owned.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { PageWindow } from '@api/helpers/dto/pagination-query.dto';
import { buildPaginatedResult } from '@api/helpers/utils/paginated-result/paginated-result.util';
import { scopedWhere } from '@api/index';
import type { BranchAgentThreadDto } from '@api/services/agent-threading/dto/agent-thread-runtime.dto';
import type { AgentThreadSnapshotDocument } from '@api/services/agent-threading/schemas/agent-thread-snapshot.schema';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { resolveLastGeneratedAsset } from '@genfeedai/agent/server';
import {
  AGENT_RUNTIME_ACTIVE_STATES,
  AgentMessageRole,
  AgentRuntimeState,
  AgentThreadKind,
  AgentThreadMode,
  AgentThreadStatus,
} from '@genfeedai/contracts';
import {
  AGENT_EXTERNAL_RUNTIME_THREAD_SOURCE,
  APP_ROUTES,
  type ModelChoices,
} from '@genfeedai/contracts/constants';
import type {
  AgentThreadRunState,
  AgentThreadRunStatus,
  AgentUiAction,
  IAgentExternalTurnInput,
  IAgentRunProjection,
  IAgentThreadExternalRuntime,
  IAgentThreadGeneratedAssets,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import {
  readRecordOrNull,
  readRecordOrUndefined,
} from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

type ThreadAttentionState = 'needs-input' | 'running' | 'updated' | null;

type AgentThreadSummary = Partial<{
  attentionState: ThreadAttentionState;
  brandLabel: string;
  decisionHref: string;
  generatedAssets: IAgentThreadGeneratedAssets;
  lastActivityAt: string;
  lastAssistantPreview: string;
  lastGeneratedAssetThumbnailUrl: string;
  lastGeneratedAssetUrl: string;
  pendingInputCount: number;
  runId: string;
  runStatus: AgentThreadRunStatus;
  runtimeState: AgentRuntimeState;
  /**
   * The thread event sequence this summary was read at: the baseline a status
   * push (`AgentThreadStatusEvent.sequence`) must beat to be newer (#5636).
   */
  statusSequence: number;
}>;

/** Pictures and videos a list row can show together. */
const LIST_ROW_ASSET_LIMIT = 4;

/** Candidate threads summarized per round trip while collecting agent runs. */
const AGENT_RUN_BATCH_SIZE = 50;

type AgentThreadWithSummary = AgentRoomDocument & AgentThreadSummary;

export type AgentExternalTurnAppendResult = {
  assistantMessage: AgentMessageDocument;
  thread: AgentRoomDocument;
  userMessage: AgentMessageDocument;
};

function toExternalTurnUserMessage(
  turn: {
    brandId?: string;
    organizationId: string;
    threadId: string;
    turnId?: string;
    userId: string;
  },
  input: Pick<
    IAgentExternalTurnInput,
    'runtimeKey' | 'startedAt' | 'userMessage'
  >,
) {
  const { brandId, organizationId, threadId, turnId, userId } = turn;
  return {
    ...(turnId
      ? { id: buildExternalTurnMessageId(threadId, turnId, 'user') }
      : {}),
    ...(brandId ? { brandId } : {}),
    content: input.userMessage,
    metadata: {
      externalRuntime: { runtimeKey: input.runtimeKey },
      source: AGENT_EXTERNAL_RUNTIME_THREAD_SOURCE,
      ...(input.startedAt ? { startedAt: input.startedAt } : {}),
    },
    organizationId,
    role: AgentMessageRole.USER,
    room: threadId,
    userId,
  };
}

@Traced()
@Injectable()
export class AgentThreadsService extends BaseService<
  AgentRoomDocument,
  Partial<AgentRoomDocument>,
  Partial<AgentRoomDocument>,
  Prisma.AgentThreadWhereInput
> {
  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
    private readonly agentMessagesService: AgentMessagesService,
  ) {
    super(prisma, 'agentThread', logger);
  }

  async resolveSavedMode(userId: string): Promise<AgentThreadMode> {
    const setting = await this.prisma.setting.findFirst({
      where: { userId, isDeleted: false },
    });
    return Object.values(AgentThreadMode).includes(
      setting?.agentMode as AgentThreadMode,
    )
      ? (setting?.agentMode as AgentThreadMode)
      : AgentThreadMode.MANUAL;
  }

  // Returns one page of the user's threads, newest first, plus the total.
  // This avoids loading every thread and snapshot for the user.
  async getUserThreads(
    userId: string,
    organizationId: string,
    status: AgentThreadStatus | undefined,
    /**
     * When set, list is single-brand only. When omitted, list is full org
     * (every brand + org-scoped threads) for the user.
     */
    brandId: string | null | undefined,
    /**
     * When set, list is narrowed to threads created from that entry point
     * (`agent`, `proactive`).
     */
    source: string | null | undefined,
    window: PageWindow,
    filters: AgentThreadListFilters = {},
  ): Promise<AggregatePaginateResult<AgentThreadWithSummary>> {
    const where = this.buildUserThreadWhere(
      userId,
      organizationId,
      status,
      brandId,
      source,
      filters,
    );
    const [threads, totalDocs] = await Promise.all([
      this.findThreadDocuments(organizationId, where, window),
      this.countThreadDocuments(organizationId, where),
    ]);
    const docs = await this.attachThreadSummaries(organizationId, threads, {
      includeBrandLabels: true,
      includeGeneratedAssets: true,
    });

    return buildPaginatedResult(docs, totalDocs, window.page, window.limit);
  }

  private buildUserThreadWhere(
    userId: string,
    organizationId: string,
    status?: AgentThreadStatus,
    brandId?: string | null,
    source?: string | null,
    filters: AgentThreadListFilters = {},
  ): Record<string, unknown> {
    const where: Record<string, unknown> = scopedWhere(organizationId, {
      ...(filters.ownerWhere ? { AND: [filters.ownerWhere] } : { userId }),
    });

    if (filters.kind) {
      where.kind = filters.kind;
    }

    if (filters.parentThreadId) {
      where.parentThreadId = filters.parentThreadId;
    }

    if (status) {
      where.status = status;
    }

    if (brandId) {
      where.brandId = brandId;
    }

    if (source) {
      where.source = source;
    }

    return where;
  }

  archiveThread(
    threadId: string,
    organizationId: string,
  ): Promise<AgentRoomDocument> {
    return this.updateThreadStatus(
      threadId,
      organizationId,
      AgentThreadStatus.ARCHIVED,
    );
  }

  async archiveAllThreads(
    userId: string,
    organizationId: string,
    brandId?: string | null,
  ): Promise<number> {
    const result = await this.delegate.updateMany({
      data: { status: AgentThreadStatus.ARCHIVED },
      // The master is never archived, in bulk or one by one (#8526).
      where: scopedWhere(organizationId, {
        ...(brandId ? { brandId } : {}),
        kind: { not: AgentThreadKind.MASTER },
        status: AgentThreadStatus.ACTIVE,
        userId,
      }),
    });

    return result.count ?? 0;
  }

  async updateThreadMetadata(
    threadId: string,
    organizationId: string,
    payload: Partial<{
      isPinned: boolean;
      mode: string;
      requestedModel: string;
      runtimeKey: string;
      title: string;
      systemPrompt: string;
      memoryEntryIds: string[];
      modelChoices: ModelChoices;
    }>,
  ): Promise<AgentRoomDocument> {
    await assertThreadMemoriesOwned(
      this.prisma,
      organizationId,
      payload.memoryEntryIds,
    );
    const { modelChoices, ...fields } = payload;
    return this.updateThreadFields(threadId, organizationId, {
      ...fields,
      ...(modelChoices
        ? {
            config: await this.mergeModelChoices(
              threadId,
              organizationId,
              modelChoices,
            ),
          }
        : {}),
    });
  }

  /** The picks live beside other settings in `config`, which must survive. */
  private async mergeModelChoices(
    threadId: string,
    organizationId: string,
    modelChoices: ModelChoices,
  ): Promise<Record<string, unknown>> {
    const thread = await this.findOne(
      scopedWhere(organizationId, { id: threadId }),
    );
    if (!thread) {
      throw new NotFoundException('Thread', threadId);
    }
    return {
      ...readRecordOrNull(thread.config),
      [AGENT_THREAD_MODEL_CHOICES_CONFIG_KEY]: modelChoices,
    };
  }

  /**
   * Records a turn that ran outside Genfeed on the user's own CLI
   * subscription (Claude Code / Codex via Genfeed Desktop). Writes the user
   * and assistant messages and remembers the CLI session for resume. It
   * deliberately never touches credits: the model call was not Genfeed's.
   */
  /** The member's message of a local turn, ready to save when it starts. */
  async buildExternalTurnUserMessage(
    turn: {
      organizationId: string;
      threadId: string;
      turnId: string;
      userId: string;
    },
    input: Pick<IAgentExternalTurnInput, 'runtimeKey' | 'userMessage'>,
  ) {
    const thread = await this.findOne(
      scopedWhere(turn.organizationId, {
        id: turn.threadId,
        userId: turn.userId,
      }),
    );
    if (!thread) throw new NotFoundException('Thread', turn.threadId);
    return toExternalTurnUserMessage(
      { ...turn, brandId: thread.brandId ?? undefined },
      input,
    );
  }

  async appendExternalTurn(
    threadId: string,
    organizationId: string,
    userId: string,
    input: IAgentExternalTurnInput,
    /** Cards the shared executor returned for this turn, saved with the reply. */
    uiActions: readonly AgentUiAction[] = [],
    /**
     * Writes the thread under the turn's hold and says whether it still had
     * it. Omitted for an older Desktop, whose turns hold nothing.
     */
    updateUnderHold?: (data: {
      config: Prisma.InputJsonValue;
      runtimeKey: string;
    }) => Promise<boolean>,
  ): Promise<AgentExternalTurnAppendResult> {
    const thread = await this.findOne(
      scopedWhere(organizationId, { id: threadId, userId }),
    );

    if (!thread) {
      throw new NotFoundException('Thread', threadId);
    }

    if (
      String(thread.status ?? '').toLowerCase() === AgentThreadStatus.ARCHIVED
    ) {
      throw new BadRequestException(
        'This thread is archived. Unarchive it before sending messages or running actions.',
      );
    }

    const completedAt = input.completedAt ?? new Date().toISOString();
    const brandId = thread.brandId ?? undefined;
    const toolCalls = input.toolCalls ?? [];
    const isIncomplete =
      input.outcome === 'failed' || input.outcome === 'stopped';
    const previousRuntime = readAgentThreadExternalRuntime(thread.config);
    const externalRuntime: IAgentThreadExternalRuntime = {
      ...(updateUnderHold && thread.executionDeviceId
        ? { deviceId: thread.executionDeviceId }
        : {}),
      runtimeKey: input.runtimeKey,
      // A turn cut off before its session started keeps the one before it.
      sessionId:
        input.sessionId ??
        (isIncomplete && previousRuntime?.runtimeKey === input.runtimeKey
          ? previousRuntime.sessionId
          : null),
      updatedAt: completedAt,
    };

    // Already there when the turn was shown live: the id is the same.
    const userMessage = await this.agentMessagesService.addMessage(
      toExternalTurnUserMessage(
        { brandId, organizationId, threadId, turnId: input.turnId, userId },
        input,
      ),
    );

    const assistantMessage = await this.agentMessagesService.addMessage({
      ...(input.turnId
        ? {
            id: buildExternalTurnMessageId(threadId, input.turnId, 'assistant'),
          }
        : {}),
      ...(brandId ? { brandId } : {}),
      content: buildExternalTurnReply(input),
      metadata: {
        externalRuntime: {
          billing: 'user-subscription',
          ...(input.turnId ? { turnId: input.turnId } : {}),
          completedAt,
          ...(input.model ? { model: input.model } : {}),
          ...(isIncomplete ? { outcome: input.outcome } : {}),
          runtimeKey: input.runtimeKey,
          sessionId: externalRuntime.sessionId,
          ...(input.usage ? { usage: input.usage } : {}),
        },
        source: AGENT_EXTERNAL_RUNTIME_THREAD_SOURCE,
        toolCalls: toolCalls.map(toExternalToolCallMetadata),
        ...(uiActions.length > 0 ? { uiActions: [...uiActions] } : {}),
      },
      organizationId,
      role: AgentMessageRole.ASSISTANT,
      room: threadId,
      toolCalls: toolCalls.map((toolCall) => ({
        ...(toolCall.durationMs !== undefined
          ? { durationMs: toolCall.durationMs }
          : {}),
        ...(toolCall.error ? { error: toolCall.error } : {}),
        ...(toolCall.argsSummary
          ? { parameters: { summary: toolCall.argsSummary } }
          : {}),
        status: toolCall.status,
        toolName: toolCall.name,
      })),
      userId,
    });

    const update = {
      config: {
        ...(thread.config ?? {}),
        [AGENT_THREAD_EXTERNAL_RUNTIME_CONFIG_KEY]: externalRuntime,
      },
      runtimeKey: input.runtimeKey,
    };
    if (updateUnderHold) {
      const isApplied = await updateUnderHold(
        update as unknown as {
          config: Prisma.InputJsonValue;
          runtimeKey: string;
        },
      );
      return {
        assistantMessage,
        thread: isApplied ? { ...thread, ...update } : thread,
        userMessage,
      };
    }
    const updatedThread = await this.updateThreadFields(
      threadId,
      organizationId,
      update,
    );

    return { assistantMessage, thread: updatedThread, userMessage };
  }

  async branchThread(
    threadId: string,
    organizationId: string,
    userId: string,
    options?: BranchAgentThreadDto,
  ): Promise<AgentRoomDocument> {
    const parent = await this.findOne(
      scopedWhere(organizationId, { id: threadId, userId }),
    );

    if (!parent) {
      throw new NotFoundException('Thread', threadId);
    }

    const cutoff = options?.sourceTurnId
      ? await this.agentMessagesService.findBranchCutoff(
          threadId,
          organizationId,
          options.sourceTurnId,
        )
      : undefined;
    const cloned = await this.create({
      ...(parent.runtimeKey ? { runtimeKey: parent.runtimeKey } : {}),
      brandId: parent.brandId,
      config: {
        [AGENT_THREAD_MODEL_CHOICES_CONFIG_KEY]: readAgentThreadModelChoices(
          parent.config,
        ),
      },
      contextVersion: 1,
      isLegacyBrandFallbackEligible: false,
      organizationId: parent.organizationId,
      parentThreadId: parent.id,
      source: parent.source,
      systemPrompt: parent.systemPrompt,
      scopeChangeProvenance: parent.brandId
        ? [
            {
              acceptedAt: new Date().toISOString(),
              actorUserId: userId,
              brandId: parent.brandId,
              fromContextVersion: 0,
              id: randomUUID(),
              previousBrandId: null,
              source: 'thread_created',
              toContextVersion: 1,
            },
          ]
        : [],
      title:
        options?.title?.trim() ||
        (parent.title ? `${parent.title} (branch)` : 'Branched thread'),
      userId,
    });

    await this.agentMessagesService.copyMessages(
      threadId,
      cloned.id,
      organizationId,
      cutoff,
    );

    return cloned;
  }

  unarchiveThread(
    threadId: string,
    organizationId: string,
  ): Promise<AgentRoomDocument> {
    return this.updateThreadStatus(
      threadId,
      organizationId,
      AgentThreadStatus.ACTIVE,
    );
  }

  private async updateThreadStatus(
    threadId: string,
    organizationId: string,
    status: AgentThreadStatus,
  ): Promise<AgentRoomDocument> {
    const updated = (await this.delegate.update({
      where: scopedWhere(organizationId, { id: threadId }),
      data: { status },
    })) as AgentRoomDocument | null;

    if (!updated) {
      throw new NotFoundException('Thread', threadId);
    }

    return updated;
  }

  private async updateThreadFields(
    threadId: string,
    organizationId: string,
    update: Record<string, unknown>,
  ): Promise<AgentRoomDocument> {
    const updated = (await this.delegate.update({
      where: scopedWhere(organizationId, { id: threadId }),
      data: update,
    })) as AgentRoomDocument | null;

    if (!updated) {
      throw new NotFoundException('Thread', threadId);
    }

    return updated;
  }

  private async findThreadDocuments(
    organizationId: string,
    filters?: Record<string, unknown>,
    window?: Pick<PageWindow, 'limit' | 'skip'>,
  ): Promise<AgentRoomDocument[]> {
    const where: Record<string, unknown> = {
      isDeleted: false,
      organizationId,
      ...filters,
    };

    return this.delegate.findMany({
      // `id` keeps threads with equal timestamps from repeating across pages.
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      ...(window ? { skip: window.skip, take: window.limit } : {}),
      where,
    }) as Promise<AgentRoomDocument[]>;
  }

  private countThreadDocuments(
    organizationId: string,
    filters?: Record<string, unknown>,
  ): Promise<number> {
    return this.delegate.count({
      where: { isDeleted: false, organizationId, ...filters },
    });
  }

  /**
   * Joins a page of threads with their snapshots and latest executions. Every
   * lookup is keyed by the page's thread ids, so cost follows the page size.
   * Callers that do not render thumbnails or brand names skip those lookups.
   */
  private async attachThreadSummaries(
    organizationId: string,
    threads: AgentRoomDocument[],
    options: { includeBrandLabels: boolean; includeGeneratedAssets: boolean },
  ): Promise<AgentThreadWithSummary[]> {
    if (threads.length === 0) {
      return [];
    }

    const threadIds = threads.map((thread) => thread.id);

    if (threadIds.length === 0) {
      return threads as AgentThreadWithSummary[];
    }

    const [snapshotsByThreadId, latestExecutionsByThreadId, assetsByThreadId] =
      await Promise.all([
        readThreadListSnapshots(this.prisma, organizationId, threadIds),
        readLatestThreadExecutions(this.prisma, organizationId, threadIds),
        options.includeGeneratedAssets
          ? readThreadAssetCandidates(this.prisma, organizationId, threadIds)
          : new Map<string, ThreadAssetCandidates>(),
      ]);
    const brandLabelsById = options.includeBrandLabels
      ? await this.findBrandLabelsByIds(
          organizationId,
          threads
            .map((thread) => thread.brandId)
            .filter((brandId): brandId is string => Boolean(brandId)),
        )
      : new Map<string, string>();

    const heldTurnsByThreadId = await readHeldLocalTurns(
      this.prisma,
      organizationId,
      snapshotsByThreadId,
    );

    return threads.map((thread) => {
      const snapshot = snapshotsByThreadId.get(String(thread.id));
      const latestExecution = resolveLatestRun(
        snapshot,
        latestExecutionsByThreadId.get(String(thread.id)),
        heldTurnsByThreadId.get(String(thread.id))?.turnId,
      );
      const brandLabel = thread.brandId
        ? brandLabelsById.get(thread.brandId)
        : undefined;
      return {
        ...thread,
        modelChoices: readAgentThreadModelChoices(thread.config),
        ...(brandLabel ? { brandLabel } : {}),
        ...this.buildThreadSummary(
          String(thread.id),
          snapshot,
          latestExecution,
          assetsByThreadId.get(String(thread.id)),
        ),
      };
    }) as AgentThreadWithSummary[];
  }

  /**
   * The latest agent runs across the user's active threads (newest thread
   * first), at most `limit` of them.
   *
   * The database picks the threads that can be a run, so idle threads are
   * never loaded; run state is then derived from each candidate's snapshot and
   * latest execution, in small batches until `limit` runs are found.
   * Thumbnails and brand names are not part of a run row, so only the returned
   * runs get a brand label.
   */
  async listAgentRuns(
    userId: string,
    organizationId: string,
    brandId: string | null | undefined,
    limit: number,
  ): Promise<IAgentRunProjection[]> {
    const where = this.buildUserThreadWhere(
      userId,
      organizationId,
      AgentThreadStatus.ACTIVE,
      brandId,
    );
    const projectedAt = new Date().toISOString();
    const recentCutoff = Date.now() - 24 * 60 * 60 * 1000;
    const candidateIds = await readAgentRunCandidateThreadIds(this.prisma, {
      brandId,
      organizationId,
      recentSince: new Date(recentCutoff),
      userId,
    });
    const runs: IAgentRunProjection[] = [];

    for (
      let start = 0;
      runs.length < limit && start < candidateIds.length;
      start += AGENT_RUN_BATCH_SIZE
    ) {
      const batch = await this.findThreadDocuments(organizationId, {
        ...where,
        id: { in: candidateIds.slice(start, start + AGENT_RUN_BATCH_SIZE) },
      });
      const threads = await this.attachThreadSummaries(organizationId, batch, {
        includeBrandLabels: false,
        includeGeneratedAssets: false,
      });
      for (const thread of threads) {
        const runtimeState = thread.runtimeState ?? AgentRuntimeState.READY;
        const isRecentFailure =
          AGENT_RUN_STOPPED_STATES.has(runtimeState) &&
          this.isRecentActivity(thread.lastActivityAt, recentCutoff);
        if (
          !AGENT_RUNTIME_ACTIVE_STATES.has(runtimeState) &&
          !isRecentFailure
        ) {
          continue;
        }

        runs.push({
          brandId: thread.brandId ?? null,
          brandLabel: null,
          decisionHref:
            thread.decisionHref ?? `${APP_ROUTES.AGENT.ROOT}/${thread.id}`,
          id: thread.runId ?? `thread-run:${thread.id}`,
          inputRequestId: this.readInputRequestIdFromHref(thread.decisionHref),
          isProjectionStale: false,
          projectedAt,
          runtimeState,
          startedAt: thread.lastActivityAt ?? null,
          threadId: thread.id,
          threadTitle: thread.title ?? null,
        });
      }
    }

    const page = runs.slice(0, limit);
    const brandLabelsById = await this.findBrandLabelsByIds(
      organizationId,
      page.map((run) => run.brandId).filter((id): id is string => Boolean(id)),
    );

    return page.map((run) => ({
      ...run,
      brandLabel: run.brandId
        ? (brandLabelsById.get(run.brandId) ?? null)
        : null,
    }));
  }

  private buildThreadSummary(
    threadId: string,
    snapshot?: AgentThreadSnapshotDocument | null,
    latestExecution?: WorkflowExecutionRecord | null,
    generated?: ThreadAssetCandidates,
  ): AgentThreadSummary {
    const pictures = (generated?.assets ?? []).filter(
      (asset) => asset.kind === 'image',
    );
    const lastGeneratedAsset = resolveLastGeneratedAsset({
      ingredient: pictures[0],
      metadata: snapshot
        ? readRecordOrUndefined(snapshot.lastAssistantMessage)?.metadata
        : undefined,
      metadataCreatedAt: snapshot
        ? readStringField(
            readRecordOrUndefined(snapshot.lastAssistantMessage),
            'createdAt',
          )
        : undefined,
    });

    // Only a generated image has a thumbnail; the reply may name its original
    // or the thumbnail itself.
    const lastPicture = pictures.find(
      (asset) =>
        asset.url === lastGeneratedAsset?.url ||
        asset.thumbnailUrl === lastGeneratedAsset?.url,
    );
    const lastGeneratedAssetThumbnailUrl = lastPicture?.thumbnailUrl;

    // A reply can show a picture this thread did not generate. That one is the
    // row's picture then, so the generated ones step aside.
    const isReplyPictureElsewhere =
      lastGeneratedAsset?.kind === 'image' && !lastPicture;
    const generatedAssets =
      generated && !isReplyPictureElsewhere
        ? {
            count: generated.count,
            latest: generated.assets
              .slice(0, LIST_ROW_ASSET_LIMIT)
              .map(({ createdAt: _createdAt, ...asset }) => asset),
          }
        : undefined;

    const {
      activeRun,
      hasPendingConfirmation,
      isLatestRun,
      pendingInputRequests,
      pendingInputCount,
      runStatus,
      runtimeState,
    } = resolveRunState(snapshot, latestExecution);

    if (!snapshot) {
      return {
        attentionState:
          runtimeState === AgentRuntimeState.RUNNING ? 'running' : null,
        decisionHref: `${APP_ROUTES.AGENT.ROOT}/${threadId}`,
        generatedAssets,
        lastActivityAt: latestExecution?.createdAt?.toISOString(),
        lastGeneratedAssetThumbnailUrl,
        lastGeneratedAssetUrl: lastGeneratedAsset?.url,
        pendingInputCount,
        runId: latestExecution?.id,
        runStatus,
        runtimeState,
        statusSequence: 0,
      };
    }

    const inputRequestId = readStringField(
      readRecordOrUndefined(pendingInputRequests.at(-1)),
      'requestId',
    );
    const decisionHref = this.buildDecisionHref(threadId, {
      hasPendingConfirmation,
      inputRequestId,
      runtimeState,
    });
    const lastAssistantMessage = readRecordOrUndefined(
      snapshot.lastAssistantMessage,
    );
    const lastMeaningfulTimelineAssistant = [...(snapshot.timeline ?? [])]
      .reverse()
      .map((entry) => readRecordOrUndefined(entry))
      .find(
        (entry) =>
          readStringField(entry, 'kind') === 'assistant' &&
          Boolean(readStringField(entry, 'detail')?.trim()),
      );
    const lastAssistantPreview =
      readStringField(lastAssistantMessage, 'content')?.trim() ||
      readStringField(lastMeaningfulTimelineAssistant, 'detail')?.trim();
    const lastActivityAt =
      (lastAssistantPreview
        ? readStringField(lastAssistantMessage, 'content')?.trim()
          ? readStringField(lastAssistantMessage, 'createdAt')
          : readStringField(lastMeaningfulTimelineAssistant, 'createdAt')
        : undefined) ??
      readStringField(activeRun, 'completedAt') ??
      readStringField(activeRun, 'startedAt') ??
      readStringField(readRecordOrUndefined(snapshot), 'updatedAt');

    return {
      attentionState:
        runtimeState === AgentRuntimeState.AWAITING_INPUT ||
        runtimeState === AgentRuntimeState.AWAITING_CONFIRMATION
          ? 'needs-input'
          : runtimeState === AgentRuntimeState.RUNNING
            ? 'running'
            : null,
      decisionHref,
      generatedAssets,
      lastActivityAt: !isLatestRun
        ? (latestExecution?.createdAt?.toISOString() ?? lastActivityAt)
        : lastActivityAt,
      lastAssistantPreview: lastAssistantPreview?.slice(0, 280),
      lastGeneratedAssetThumbnailUrl,
      lastGeneratedAssetUrl: lastGeneratedAsset?.url,
      pendingInputCount,
      runId: latestExecution?.id ?? readStringField(activeRun, 'runId'),
      runStatus,
      runtimeState,
      statusSequence: snapshot.lastSequence ?? 0,
    };
  }

  /** Run state of one thread, exactly as the thread list reports it. */
  resolveThreadRunState(
    snapshot: AgentThreadSnapshotDocument | null | undefined,
    latestExecution?: WorkflowExecutionRecord | null,
  ): AgentThreadRunState {
    const { pendingInputCount, runStatus, runtimeState } = resolveRunState(
      snapshot,
      latestExecution,
    );
    return { pendingInputCount, runStatus, runtimeState };
  }

  /** The thread's newest execution, as the thread list joins it. */
  async findLatestExecution(
    organizationId: string,
    threadId: string,
  ): Promise<WorkflowExecutionRecord | null> {
    const [row] = await this.prisma.workflowExecution.findMany({
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true, id: true, status: true },
      take: 1,
      where: scopedWhere(organizationId, { threadId }),
    });
    return row ?? null;
  }

  private async findBrandLabelsByIds(
    organizationId: string,
    brandIds: string[],
  ): Promise<Map<string, string>> {
    const uniqueBrandIds = [...new Set(brandIds)];
    if (uniqueBrandIds.length === 0) {
      return new Map();
    }

    const brands = await this.prisma.brand.findMany({
      select: {
        id: true,
        label: true,
      },
      where: scopedWhere(organizationId, { id: { in: uniqueBrandIds } }),
    });

    return new Map(
      brands
        .filter((brand) => Boolean(brand.label))
        .map((brand) => [brand.id, brand.label]),
    );
  }

  private buildDecisionHref(
    threadId: string,
    input: {
      hasPendingConfirmation: boolean;
      inputRequestId?: string;
      runtimeState: AgentRuntimeState;
    },
  ): string {
    const search = new URLSearchParams();
    if (input.inputRequestId) {
      search.set('inputRequestId', input.inputRequestId);
    } else if (
      input.hasPendingConfirmation ||
      input.runtimeState === AgentRuntimeState.AWAITING_CONFIRMATION
    ) {
      search.set('decision', 'confirmation');
    }
    const query = search.toString();
    return query
      ? `${APP_ROUTES.AGENT.ROOT}/${threadId}?${query}`
      : `${APP_ROUTES.AGENT.ROOT}/${threadId}`;
  }

  private readInputRequestIdFromHref(href?: string): string | null {
    if (!href?.includes('?')) {
      return null;
    }
    const query = href.slice(href.indexOf('?') + 1);
    return new URLSearchParams(query).get('inputRequestId');
  }

  private isRecentActivity(
    lastActivityAt: string | undefined,
    cutoffMs: number,
  ): boolean {
    if (!lastActivityAt) {
      return false;
    }
    const value = Date.parse(lastActivityAt);
    return Number.isFinite(value) && value >= cutoffMs;
  }
}
