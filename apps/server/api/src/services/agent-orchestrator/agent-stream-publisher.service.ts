import { AgentThreadAccessService } from '@api/collections/agent-threads/services/agent-thread-access.service';
import { AgentThreadAudienceService } from '@api/collections/agent-threads/services/agent-thread-audience.service';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { EntityIdUtil } from '@api/helpers/utils/entity-id/entity-id.util';
import { AgentThreadEngineService } from '@api/services/agent-threading/services/agent-thread-engine.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { AGENT_LOCAL_TURN_STOP_EVENT_TYPE } from '@genfeedai/contracts/constants';
import type {
  AgentDashboardOperation,
  AgentUIBlock,
  AgentUiAction,
  MediaDeliveryScope,
} from '@genfeedai/contracts/interfaces';
import type { AgentInputRequestPublishParams } from '@genfeedai/contracts/interfaces/ai/agent-input-request.interface';
import {
  assetResponseIds,
  ingredientResponseIds,
  projectMediaResponse,
} from '@genfeedai/serializers';
import type { StructuredProgressDebugPayload } from '@genfeedai/utils/server';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { RedisService } from '@libs/redis/redis.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';

const CHANNEL = 'agent-chat';

/** One message on the `agent-chat` channel. */
interface AgentChatMessage {
  data: Record<string, unknown>;
  type: string;
}

interface AgentChatEntry {
  channel: string;
  message: AgentChatMessage;
}

/** What a recorded run's settlement adds to the turn event shape. */
interface RecordedRunSettlement {
  brandId?: string | null;
  contextVersion?: number;
  sequence?: number;
  /**
   * `failed` when the run recorded `run.failed` but still produced a reply
   * (a structured failure): the client shows the reply and fails the run.
   */
  runStatus?: 'completed' | 'failed';
  error?: string;
  /** The ui-action the run executed, when it was one. */
  uiAction?: { action: string; sourceId: string };
}

// #2517 defaults — mirrored by AGENT_STREAM_COALESCE_WINDOW_MS /
// AGENT_STREAM_COALESCE_MAX_BYTES in packages/config/src/schemas/ai.schema.ts.
// Kept here only as a last-resort fallback if ConfigService is unavailable
// (e.g. constructed outside DI in a test).
const DEFAULT_COALESCE_WINDOW_MS = 50;
const DEFAULT_COALESCE_MAX_BYTES = 2048;

/**
 * A run's buffered-but-not-yet-published live token deltas. Deltas are no
 * longer persisted per-token (#2517 item 1 — `assistant.finalized` is the
 * durable record); this buffer exists purely to coalesce the live transport
 * fan-out so a fast-streaming LLM response collapses from one Redis publish
 * + socket.io emit per token into a handful of publishes per response.
 *
 * `threadId`/`runId`/`userId` are captured once, from the first token of the
 * run, and reused for every flush of that key — the thread and caller cannot
 * change mid-run, so re-validating per token is wasted work on the hot path.
 */
interface PendingTokenBuffer {
  bytes: number;
  runId?: string;
  threadId: string;
  timer?: ReturnType<typeof setTimeout>;
  tokens: string[];
  userId: string;
}

@Traced()
@Injectable()
export class AgentStreamPublisherService {
  private readonly constructorName = String(this.constructor.name);
  private readonly pendingTokenBuffers = new Map<string, PendingTokenBuffer>();

  constructor(
    private readonly redisService: RedisService,
    private readonly loggerService: LoggerService,
    @Optional()
    private readonly agentThreadsService?: AgentThreadsService,
    @Optional()
    private readonly agentThreadEngineService?: AgentThreadEngineService,
    @Optional()
    private readonly configService?: ConfigService,
    @Optional() private readonly mediaIssuer?: AuthorizedMediaUrlService,
    @Optional() private readonly threadAccess?: AgentThreadAccessService,
    @Optional()
    private readonly audienceService?: AgentThreadAudienceService,
  ) {}

  /**
   * Names the members with live access to the thread on a thread-scoped event,
   * so everyone a thread is shared with sees it live (#9938). The API resolves
   * the audience with the thread access check; the gateway only routes by it.
   * An event the audience cannot be resolved for names the sender alone.
   */
  private async withAudience(
    message: AgentChatMessage,
  ): Promise<AgentChatMessage> {
    const { data } = message;
    const threadId = typeof data.threadId === 'string' ? data.threadId : null;
    if (!this.audienceService || !threadId || !EntityIdUtil.isValid(threadId)) {
      return message;
    }
    const audience = await this.audienceService.resolve(threadId);
    if (!audience) {
      return message;
    }
    return {
      ...message,
      data: {
        ...data,
        organizationId: audience.organizationId,
        recipientUserIds: audience.recipientUserIds,
      },
    };
  }

  private async publishAgentChat(message: AgentChatMessage): Promise<void> {
    await this.redisService.publish(CHANNEL, await this.withAudience(message));
  }

  private async withAudienceEntry(
    entry: AgentChatEntry,
  ): Promise<AgentChatEntry> {
    return { ...entry, message: await this.withAudience(entry.message) };
  }

  /** Authorize typed media before both durable events and live transport. */
  async projectMediaPayload<T extends { threadId: string; userId: string }>(
    data: T,
  ): Promise<T> {
    if (!this.configService?.isAuthorizedMediaDeliveryEnabled) return data;
    const ids = ingredientResponseIds(data);
    const assetIds = assetResponseIds(data);
    if (ids.length === 0 && assetIds.length === 0) return data;
    const scope = await this.resolveMediaScope(data);
    if (!scope || !this.mediaIssuer)
      return projectMediaResponse(data, [], false) as T;
    const [ingredients, assets] = await Promise.all([
      this.mediaIssuer.projectIngredients(scope, ids),
      this.mediaIssuer.projectAssets(scope, assetIds),
    ]);
    return projectMediaResponse(data, ingredients, true, assets) as T;
  }

  /**
   * The thread's media scope for the member the event is recorded as (#9962),
   * from a live access check. A denied member gets none, so no media is signed.
   */
  private async resolveMediaScope(data: {
    threadId: string;
    userId: string;
  }): Promise<MediaDeliveryScope | null> {
    const thread = await this.agentThreadsService?.findOneSelect(
      { id: data.threadId, isDeleted: false },
      { organizationId: true },
    );
    if (!thread?.organizationId || !this.threadAccess) return null;
    try {
      return await this.threadAccess.resolveMediaScope(
        { organizationId: thread.organizationId, userId: data.userId },
        data.threadId,
      );
    } catch (error: unknown) {
      if (
        error instanceof NotFoundException ||
        error instanceof ForbiddenException
      ) {
        return null;
      }
      throw error;
    }
  }

  private getCoalesceWindowMs(): number {
    return (
      Number(this.configService?.get('AGENT_STREAM_COALESCE_WINDOW_MS')) ||
      DEFAULT_COALESCE_WINDOW_MS
    );
  }

  private getCoalesceMaxBytes(): number {
    return (
      Number(this.configService?.get('AGENT_STREAM_COALESCE_MAX_BYTES')) ||
      DEFAULT_COALESCE_MAX_BYTES
    );
  }

  private tokenBufferKey(threadId: string, runId?: string): string {
    return `${threadId}:${runId ?? 'stream'}`;
  }

  /**
   * Pop and clear the pending buffer for `key`, returning a ready-to-publish
   * Redis batch entry (or `null` if there was nothing buffered). Clears any
   * armed flush timer so a stale timer can never fire against an
   * already-flushed / already-deleted buffer entry.
   */
  private buildFlushEntry(key: string): AgentChatEntry | null {
    const pending = this.pendingTokenBuffers.get(key);
    if (!pending) {
      return null;
    }

    if (pending.timer) {
      clearTimeout(pending.timer);
    }
    this.pendingTokenBuffers.delete(key);

    if (pending.tokens.length === 0) {
      return null;
    }

    return {
      channel: CHANNEL,
      message: {
        data: {
          runId: pending.runId,
          threadId: pending.threadId,
          token: pending.tokens.join(''),
          timestamp: new Date().toISOString(),
          userId: pending.userId,
        },
        type: 'agent:token',
      },
    };
  }

  /**
   * Timer-triggered flush. Runs outside any caller's awaited chain (it's
   * scheduled via `setTimeout`), so unlike the byte-threshold flush inside
   * `publishToken` — whose promise is awaited and errors bubble to the
   * caller's own error handling — this path must swallow and log its own
   * errors or it becomes an unhandled promise rejection.
   */
  private flushTokenBufferOnTimer(key: string): void {
    const entry = this.buildFlushEntry(key);
    if (!entry) {
      return;
    }
    this.withAudienceEntry(entry)
      .then((withAudience) =>
        this.redisService.publish(withAudience.channel, withAudience.message),
      )
      .catch((error) => {
        this.loggerService.warn(
          `${this.constructorName} coalesced token flush failed for ${key}`,
          { error: error instanceof Error ? error.message : String(error) },
        );
      });
  }

  private async persistThreadEvent(
    threadId: string,
    params: {
      commandId: string;
      type:
        | 'assistant.delta'
        | 'assistant.finalized'
        | 'error.raised'
        | 'input.requested'
        | 'input.resolved'
        | 'thread.turn_requested'
        | 'thread.turn_started'
        | 'tool.completed'
        | 'tool.progress'
        | 'tool.started'
        | 'ui.blocks_updated'
        | 'work.completed'
        | 'work.started'
        | 'work.updated'
        | 'run.interrupted'
        | 'run.cancelled'
        | 'run.completed'
        | 'run.failed';
      payload: Record<string, unknown>;
      runId?: string;
      userId?: string;
    },
  ): Promise<number | undefined> {
    if (!this.agentThreadEngineService || !this.agentThreadsService) {
      return undefined;
    }
    try {
      if (!EntityIdUtil.isValid(threadId)) {
        return undefined;
      }

      const thread = await this.agentThreadsService.findOneSelect(
        { id: threadId },
        { organizationId: true },
      );

      const organizationId = thread?.organizationId;

      if (!organizationId) {
        return undefined;
      }

      const event = await this.agentThreadEngineService.appendEvent({
        commandId: params.commandId,
        metadata: { origin: 'stream-publisher' },
        organizationId,
        payload: params.payload,
        runId: params.runId,
        threadId,
        type: params.type,
        userId: params.userId,
      });
      return event.sequence;
    } catch {
      // Persisted thread events should not break live stream fan-out.
      return undefined;
    }
  }

  private async authorizeTurnSignal(data: {
    organizationId: string;
    threadId: string;
    userId: string;
  }): Promise<void> {
    if (!this.agentThreadsService) {
      throw new Error('Threads service is required to publish turn signals');
    }
    if (!EntityIdUtil.isValid(data.threadId)) {
      throw new BadRequestException('Invalid threadId');
    }
    if (!EntityIdUtil.isValid(data.organizationId)) {
      throw new BadRequestException('Invalid organizationId');
    }
    if (!data.userId || data.userId.trim() === '') {
      throw new BadRequestException('Invalid userId');
    }
    const thread = await this.agentThreadsService.findOneSelect(
      {
        id: data.threadId,
        organizationId: data.organizationId,
        userId: data.userId,
        isDeleted: false,
      },
      { id: true },
    );
    if (
      !thread &&
      // A member sending a turn in a thread shared with them signals as
      // themselves (#9937); their share is read live.
      !(await this.threadAccess?.hasAccess(
        { organizationId: data.organizationId, userId: data.userId },
        data.threadId,
        'collaborate',
      ))
    ) {
      throw new NotFoundException(`Thread "${data.threadId}" not found`);
    }
  }

  async publishTurnAccepted(data: {
    acceptedAt: string;
    clientRequestId: string;
    organizationId: string;
    runId: string;
    threadId: string;
    userId: string;
  }): Promise<void> {
    await this.authorizeTurnSignal(data);
    await this.publishAgentChat({
      data,
      type: 'agent:turn_accepted',
    });
  }

  async publishTurnPhase(data: {
    organizationId: string;
    phase: 'preparing' | 'waiting_for_lane';
    runId: string;
    threadId: string;
    timestamp: string;
    userId: string;
  }): Promise<void> {
    // Keep phases transient: this run has not acquired the execution lane.
    await this.authorizeTurnSignal(data);
    const label =
      data.phase === 'preparing'
        ? 'Agent preparing response'
        : 'Agent acquiring execution lane';
    const payload = {
      label,
      phase: data.phase,
      status: 'running' as const,
      timestamp: data.timestamp,
    };
    await this.publishAgentChat({
      data: {
        ...payload,
        event: 'started',
        organizationId: data.organizationId,
        runId: data.runId,
        threadId: data.threadId,
        userId: data.userId,
      },
      type: 'agent:work_event',
    });
  }

  async publishStreamStart(data: {
    threadId: string;
    model: string;
    runId?: string;
    startedAt?: string;
    userId: string;
  }) {
    await this.persistThreadEvent(data.threadId, {
      commandId: `thread-start:${data.threadId}:${data.runId ?? data.startedAt ?? 'stream'}`,
      payload: {
        model: data.model,
        startedAt: data.startedAt,
      },
      runId: data.runId,
      type: 'thread.turn_started',
      userId: data.userId,
    });

    await this.publishAgentChat({
      data: { ...data, timestamp: new Date().toISOString() },
      type: 'agent:stream_start',
    });
  }

  /**
   * A turn that runs on a member's computer began (#14336). It becomes the
   * thread's active run, so every client follows it like a cloud run. Safe to
   * repeat: the events are recorded once.
   */
  async publishLocalTurnStart(data: {
    content: string;
    model: string;
    runId: string;
    startedAt: string;
    threadId: string;
    userId: string;
  }): Promise<void> {
    const { content, ...start } = data;
    await this.persistThreadEvent(data.threadId, {
      commandId: `turn-requested:${data.runId}`,
      payload: { content, model: data.model, startedAt: data.startedAt },
      runId: data.runId,
      type: 'thread.turn_requested',
      userId: data.userId,
    });
    await this.publishStreamStart(start);
  }

  /**
   * Text a local turn wrote. It arrives in batches already, so it is not
   * buffered again. `offset` is its place in the reply, which lets a client
   * that joined mid-turn put it after the text its snapshot had.
   */
  async publishLocalTurnText(data: {
    offset: number;
    runId: string;
    threadId: string;
    token: string;
    userId: string;
  }): Promise<void> {
    await this.publishAgentChat({
      data: { ...data, timestamp: new Date().toISOString() },
      type: 'agent:token',
    });
  }

  /** Asks the computer running a local turn to stop it now. */
  async publishLocalTurnStop(data: {
    runId: string;
    threadId: string;
    userId: string;
  }): Promise<void> {
    await this.publishAgentChat({
      data,
      type: AGENT_LOCAL_TURN_STOP_EVENT_TYPE,
    });
  }

  /**
   * Live-transport only (#2517 item 1) — token deltas are no longer persisted
   * as `assistant.delta` thread events. `assistant.finalized` (written once,
   * in `publishDone`) is the durable record; deltas exist solely to drive the
   * live UI. `'assistant.delta'` remains a valid `persistThreadEvent` type
   * and thread-timeline branch for historical rows written before this
   * change, and for the CLI's independent event-type vocabulary — only the
   * write here was removed.
   *
   * Deltas are buffered per run (#2517 item 2) and flushed as one Redis
   * publish when the coalescing window elapses or the byte threshold is hit,
   * whichever is first — collapsing what would otherwise be one Redis
   * publish + socket.io emit per LLM token into a handful per response.
   */
  async publishToken(data: {
    threadId: string;
    runId?: string;
    token: string;
    userId: string;
  }): Promise<void> {
    const key = this.tokenBufferKey(data.threadId, data.runId);
    let pending = this.pendingTokenBuffers.get(key);
    if (!pending) {
      pending = {
        bytes: 0,
        runId: data.runId,
        threadId: data.threadId,
        tokens: [],
        userId: data.userId,
      };
      this.pendingTokenBuffers.set(key, pending);
    }

    pending.tokens.push(data.token);
    pending.bytes += Buffer.byteLength(data.token, 'utf8');

    if (pending.bytes >= this.getCoalesceMaxBytes()) {
      const entry = this.buildFlushEntry(key);
      if (entry) {
        const withAudience = await this.withAudienceEntry(entry);
        await this.redisService.publish(
          withAudience.channel,
          withAudience.message,
        );
      }
      return;
    }

    if (!pending.timer) {
      pending.timer = setTimeout(() => {
        this.flushTokenBufferOnTimer(key);
      }, this.getCoalesceWindowMs());
      pending.timer.unref?.();
    }
  }

  async publishReasoning(data: {
    content: string;
    threadId: string;
    runId?: string;
    userId: string;
  }) {
    await this.persistThreadEvent(data.threadId, {
      commandId: `reasoning:${data.threadId}:${data.runId ?? 'stream'}`,
      payload: {
        detail: data.content,
        label: 'Reasoning',
        status: 'running',
      },
      runId: data.runId,
      type: 'work.updated',
      userId: data.userId,
    });

    await this.publishAgentChat({
      data: { ...data, timestamp: new Date().toISOString() },
      type: 'agent:reasoning',
    });
  }

  async publishToolStart(data: {
    threadId: string;
    detail?: string;
    label?: string;
    parameters: Record<string, unknown>;
    phase?: string;
    progress?: number;
    runId?: string;
    startedAt?: string;
    toolCallId: string;
    toolName: string;
    userId: string;
  }) {
    await this.persistThreadEvent(data.threadId, {
      commandId: `tool-start:${data.toolCallId}`,
      payload: {
        detail: data.detail,
        label: data.label,
        parameters: data.parameters,
        phase: data.phase,
        progress: data.progress,
        startedAt: data.startedAt,
        status: 'running',
        toolCallId: data.toolCallId,
        toolName: data.toolName,
      },
      runId: data.runId,
      type: 'tool.started',
      userId: data.userId,
    });

    await this.publishAgentChat({
      data: { ...data, timestamp: new Date().toISOString() },
      type: 'agent:tool_start',
    });
  }

  async publishToolComplete(data: {
    threadId: string;
    creditsUsed: number;
    debug?: StructuredProgressDebugPayload;
    detail?: string;
    durationMs: number;
    estimatedDurationMs?: number;
    error?: string;
    label?: string;
    parameters?: Record<string, unknown>;
    phase?: string;
    progress?: number;
    remainingDurationMs?: number;
    resultSummary?: string;
    runId?: string;
    status: 'completed' | 'failed';
    toolCallId: string;
    toolName: string;
    uiActions?: AgentUiAction[];
    userId: string;
  }) {
    data = await this.projectMediaPayload(data);
    await this.persistThreadEvent(data.threadId, {
      commandId: `tool-complete:${data.toolCallId}:${data.status}`,
      payload: {
        creditsUsed: data.creditsUsed,
        debug: data.debug,
        detail: data.detail,
        durationMs: data.durationMs,
        error: data.error,
        estimatedDurationMs: data.estimatedDurationMs,
        label: data.label,
        parameters: data.parameters,
        phase: data.phase,
        progress: data.progress,
        remainingDurationMs: data.remainingDurationMs,
        resultSummary: data.resultSummary,
        status: data.status,
        toolCallId: data.toolCallId,
        toolName: data.toolName,
      },
      runId: data.runId,
      type: 'tool.completed',
      userId: data.userId,
    });

    await this.publishAgentChat({
      data: { ...data, timestamp: new Date().toISOString() },
      type: 'agent:tool_complete',
    });
  }

  async publishDone(data: {
    threadId: string;
    /** Omitted by a run that costs no credits: the client keeps its balance. */
    creditsRemaining?: number;
    creditsUsed: number;
    durationMs?: number;
    fullContent: string;
    metadata: Record<string, unknown>;
    runId?: string;
    startedAt?: string;
    threadTitle?: string;
    toolCalls: Array<{
      creditsUsed: number;
      durationMs: number;
      error?: string;
      status: 'completed' | 'failed';
      toolName: string;
    }>;
    userId: string;
  }) {
    data = await this.projectMediaPayload(data);
    const metadata = data.metadata ?? {};

    const finalizedSequence = await this.persistThreadEvent(data.threadId, {
      commandId: `assistant-final:${data.threadId}:${data.runId ?? 'stream'}`,
      payload: {
        content: data.fullContent,
        memorySummaryRefs:
          Array.isArray(metadata.memorySummaryRefs) &&
          metadata.memorySummaryRefs.every((entry) => typeof entry === 'string')
            ? (metadata.memorySummaryRefs as string[])
            : undefined,
        messageId: `${data.threadId}:${data.runId ?? 'final'}`,
        metadata,
      },
      runId: data.runId,
      type: 'assistant.finalized',
      userId: data.userId,
    });
    const completedSequence = await this.persistThreadEvent(data.threadId, {
      commandId: `run-complete:${data.threadId}:${data.runId ?? 'stream'}`,
      payload: {
        detail: 'Agent completed',
        label: 'Agent completed',
        startedAt: data.startedAt,
        status: 'completed',
      },
      runId: data.runId,
      type: 'run.completed',
      userId: data.userId,
    });

    // Force-flush any buffered-but-unpublished token deltas synchronously so
    // no trailing text is lost when the run ends (#2517 item 2), and pipeline
    // it with the `agent:done` publish instead of awaiting each sequentially
    // (#2517 item 3). ioredis pipelines preserve command order, so the
    // trailing tokens are guaranteed to arrive before `agent:done`.
    const flushEntry = this.buildFlushEntry(
      this.tokenBufferKey(data.threadId, data.runId),
    );
    const sequence = completedSequence ?? finalizedSequence;
    const doneEntry = {
      channel: CHANNEL,
      message: {
        data: {
          ...data,
          ...(sequence !== undefined ? { sequence } : {}),
          timestamp: new Date().toISOString(),
        },
        type: 'agent:done',
      },
    };

    await this.redisService.publishBatch(
      await Promise.all(
        (flushEntry ? [flushEntry, doneEntry] : [doneEntry]).map((entry) =>
          this.withAudienceEntry(entry),
        ),
      ),
    );
  }

  /**
   * Settle a run whose thread events were already recorded through the engine
   * (a ui-action run) on the same `agent:done` / `agent:error` a turn emits,
   * without recording them twice. `sequence` is the thread's last event
   * sequence once the run's events are in, so a client whose snapshot already
   * reflects the run drops the delivery.
   */
  async publishRecordedRunSettled(
    event:
      | {
          type: 'agent:done';
          data: Parameters<AgentStreamPublisherService['publishDone']>[0] &
            RecordedRunSettlement;
        }
      | {
          type: 'agent:error';
          data: Parameters<AgentStreamPublisherService['publishError']>[0] &
            RecordedRunSettlement;
        },
  ): Promise<void> {
    await this.publishAgentChat({
      data: { ...event.data, timestamp: new Date().toISOString() },
      type: event.type,
    });
  }

  async publishError(data: {
    threadId: string;
    error: string;
    runId?: string;
    userId: string;
  }) {
    const sequence = await this.persistThreadEvent(data.threadId, {
      commandId: `run-error:${data.threadId}:${data.runId ?? 'stream'}`,
      payload: {
        error: data.error,
      },
      runId: data.runId,
      type: 'error.raised',
      userId: data.userId,
    });

    // Both failure and cancellation route through here (see
    // publishStreamCancelled/publishStreamFailure) — force-flush
    // any buffered token deltas so partial text isn't silently dropped right
    // before the error surfaces, and so the buffer's Map entry never leaks.
    const flushEntry = this.buildFlushEntry(
      this.tokenBufferKey(data.threadId, data.runId),
    );
    const errorEntry = {
      channel: CHANNEL,
      message: {
        data: {
          ...data,
          ...(sequence !== undefined ? { sequence } : {}),
          timestamp: new Date().toISOString(),
        },
        type: 'agent:error',
      },
    };

    await this.redisService.publishBatch(
      await Promise.all(
        (flushEntry ? [flushEntry, errorEntry] : [errorEntry]).map((entry) =>
          this.withAudienceEntry(entry),
        ),
      ),
    );
  }

  async publishUIBlocks(data: {
    blockIds?: string[];
    blocks?: AgentUIBlock[];
    threadId: string;
    operation: AgentDashboardOperation;
    runId?: string;
    userId: string;
  }) {
    data = await this.projectMediaPayload(data);
    await this.persistThreadEvent(data.threadId, {
      commandId: `ui-blocks:${data.threadId}:${data.runId ?? 'stream'}`,
      payload: {
        blockIds: data.blockIds,
        blocks: data.blocks,
        operation: data.operation,
      },
      runId: data.runId,
      type: 'ui.blocks_updated',
      userId: data.userId,
    });

    await this.publishAgentChat({
      data: { ...data, timestamp: new Date().toISOString() },
      type: 'agent:ui_blocks',
    });
  }

  async publishWorkEvent(data: {
    threadId: string;
    debug?: StructuredProgressDebugPayload;
    detail?: string;
    estimatedDurationMs?: number;
    event:
      | 'started'
      | 'tool_started'
      | 'tool_completed'
      | 'input_requested'
      | 'input_submitted'
      | 'completed'
      | 'failed'
      | 'cancelled'
      | 'interrupted';
    inputRequestId?: string;
    label: string;
    parameters?: Record<string, unknown>;
    phase?: string;
    progress?: number;
    remainingDurationMs?: number;
    resultSummary?: string;
    runId?: string;
    startedAt?: string;
    status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
    toolCallId?: string;
    toolName?: string;
    userId: string;
  }) {
    data = await this.projectMediaPayload(data);
    const mappedType =
      data.event === 'interrupted'
        ? 'run.interrupted'
        : data.event === 'started'
          ? 'work.started'
          : data.event === 'completed'
            ? 'work.completed'
            : data.event === 'failed'
              ? 'run.failed'
              : data.event === 'cancelled'
                ? 'run.cancelled'
                : 'work.updated';

    await this.persistThreadEvent(data.threadId, {
      commandId: `work-event:${data.threadId}:${data.event}:${data.toolCallId ?? data.runId ?? 'stream'}`,
      payload: {
        debug: data.debug,
        detail: data.detail,
        estimatedDurationMs: data.estimatedDurationMs,
        event: data.event,
        inputRequestId: data.inputRequestId,
        label: data.label,
        parameters: data.parameters,
        phase: data.phase,
        progress: data.progress,
        remainingDurationMs: data.remainingDurationMs,
        resultSummary: data.resultSummary,
        startedAt: data.startedAt,
        status: data.status,
        toolCallId: data.toolCallId,
        toolName: data.toolName,
      },
      runId: data.runId,
      type: mappedType,
      userId: data.userId,
    });

    await this.publishAgentChat({
      data: { ...data, timestamp: new Date().toISOString() },
      type: 'agent:work_event',
    });
  }

  async publishInputRequest(data: AgentInputRequestPublishParams) {
    data = await this.projectMediaPayload(data);
    await this.persistThreadEvent(data.threadId, {
      commandId: `input-request:${data.inputRequestId}`,
      payload: {
        allowFreeText: data.allowFreeText,
        ...(data.dismissible !== undefined
          ? { dismissible: data.dismissible }
          : {}),
        isMultiSelect: data.isMultiSelect,
        maxSelections: data.maxSelections,
        fieldId: data.fieldId,
        metadata: data.metadata,
        options: data.options,
        prompt: data.prompt,
        ...(data.questions ? { questions: data.questions } : {}),
        recommendedOptionId: data.recommendedOptionId,
        requestId: data.inputRequestId,
        title: data.title,
      },
      runId: data.runId,
      type: 'input.requested',
      userId: data.userId,
    });

    await this.publishAgentChat({
      data: { ...data, timestamp: new Date().toISOString() },
      type: 'agent:input_request',
    });
  }

  async publishInputResolved(data: {
    answer: string;
    threadId: string;
    inputRequestId: string;
    runId?: string;
    userId: string;
  }) {
    await this.persistThreadEvent(data.threadId, {
      commandId: `input-resolved:${data.inputRequestId}`,
      payload: {
        answer: data.answer,
        requestId: data.inputRequestId,
      },
      runId: data.runId,
      type: 'input.resolved',
      userId: data.userId,
    });

    await this.publishAgentChat({
      data: { ...data, timestamp: new Date().toISOString() },
      type: 'agent:input_resolved',
    });
  }

  // ── Agent Run Events ──

  async publishRunStart(data: {
    runId: string;
    organizationId: string;
    userId: string;
    label: string;
    timestamp: string;
  }) {
    await this.publishAgentChat({
      data,
      type: 'agent:run_start',
    });
  }

  async publishRunProgress(data: {
    runId: string;
    organizationId: string;
    userId: string;
    progress: number;
    toolName?: string;
    timestamp: string;
  }) {
    await this.publishAgentChat({
      data,
      type: 'agent:run_progress',
    });
  }

  async publishRunComplete(data: {
    runId: string;
    organizationId: string;
    userId: string;
    status: 'completed' | 'failed';
    creditsUsed?: number;
    error?: string;
    timestamp: string;
  }) {
    await this.publishAgentChat({
      data,
      type: 'agent:run_complete',
    });
  }

  async publishToolProgress(data: {
    threadId: string;
    message: string;
    progress?: number;
    runId?: string;
    toolCallId?: string;
    toolName: string;
    userId: string;
  }) {
    data = await this.projectMediaPayload(data);
    await this.persistThreadEvent(data.threadId, {
      commandId: `tool-progress:${data.toolCallId ?? `${data.toolName}:${data.runId ?? 'stream'}`}`,
      payload: {
        message: data.message,
        progress: data.progress,
        toolCallId: data.toolCallId,
        toolName: data.toolName,
      },
      runId: data.runId,
      type: 'tool.progress',
      userId: data.userId,
    });

    await this.publishAgentChat({
      data: { ...data, timestamp: new Date().toISOString() },
      type: 'agent:tool_progress',
    });
  }
}
