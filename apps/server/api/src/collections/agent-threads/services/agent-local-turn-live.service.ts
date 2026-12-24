import { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import type { AgentTurnClaimHandle } from '@api/collections/agent-threads/interfaces/agent-turn-claim.interface';
import { AgentThreadsService } from '@api/collections/agent-threads/services/agent-threads.service';
import { AgentTurnClaimsService } from '@api/collections/agent-threads/services/agent-turn-claims.service';
import { AgentStreamPublisherService } from '@api/services/agent-orchestrator/agent-stream-publisher.service';
import {
  AGENT_LOCAL_TURN_STOP_EVENT_TYPE,
  buildAgentLocalRunId,
} from '@genfeedai/contracts/constants';
import type {
  AgentLocalTurnLiveEvent,
  IAgentExternalTurnInput,
  IAgentLocalTurnLiveBatch,
  IAgentLocalTurnState,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

interface LocalTurnRef {
  threadId: string;
  turnId: string;
  userId: string;
}

/**
 * Shows a turn that runs on a member's computer to everyone reading the thread,
 * and carries Stop back to that computer (#14336).
 *
 * The turn is published as a run on the events and socket channel cloud runs
 * use, so clients show it with what they already have. Callers prove that the
 * member owns the thread; the hold proves that the turn is the running one.
 */
@Traced()
@Injectable()
export class AgentLocalTurnLiveService {
  constructor(
    private readonly claims: AgentTurnClaimsService,
    private readonly threads: AgentThreadsService,
    private readonly messages: AgentMessagesService,
    private readonly publisher: AgentStreamPublisherService,
    private readonly logger: LoggerService,
  ) {}

  /** Publishes one batch of a running turn. A turn that lost its hold adds nothing. */
  async record(
    turn: AgentTurnClaimHandle & { userId: string },
    batch: Omit<IAgentLocalTurnLiveBatch, 'fence'>,
  ): Promise<IAgentLocalTurnState> {
    const { userId, ...claim } = turn;
    const { start } = batch;
    if (start) {
      const state = await this.claims.renew(claim);
      if (!state.isHeld) return state;
      await this.messages.addMessage(
        await this.threads.buildExternalTurnUserMessage(
          { ...claim, userId },
          start,
        ),
      );
      await this.publishStart(turn, start);
      await this.claims.settleCommand(claim, 'started');
    }

    const { added, ...state } = await this.claims.recordLive(claim, {
      sequence: batch.sequence,
      text: batch.events
        .map((event) => (event.type === 'text' ? event.text : ''))
        .join(''),
    });
    if (added) await this.publish(turn, batch.events, added);
    return state;
  }

  /**
   * Makes the turn the thread's active run, so every client follows it like a
   * cloud run. Safe to repeat: the events are recorded once.
   */
  private async publishStart(
    { threadId, turnId, userId }: LocalTurnRef,
    start: NonNullable<IAgentLocalTurnLiveBatch['start']>,
  ): Promise<void> {
    const runId = buildAgentLocalRunId(turnId);
    const model = start.model ?? start.runtimeKey;
    const startedAt = new Date().toISOString();
    await this.publisher.persistThreadEvent(threadId, {
      commandId: `turn-requested:${runId}`,
      payload: { content: start.userMessage, model, startedAt },
      runId,
      type: 'thread.turn_requested',
      userId,
    });
    await this.publisher.publishStreamStart({
      model,
      runId,
      startedAt,
      threadId,
      userId,
    });
  }

  private async publish(
    { threadId, turnId, userId }: LocalTurnRef,
    events: readonly AgentLocalTurnLiveEvent[],
    added: { offset: number; text: string },
  ): Promise<void> {
    const run = { runId: buildAgentLocalRunId(turnId), threadId, userId };
    const end = added.offset + added.text.length;
    let { offset } = added;
    for (const event of events) {
      if (event.type === 'text') {
        const token = event.text.slice(0, end - offset);
        if (token) {
          // It arrives in batches, so it is not buffered again. `offset` lets a
          // client that joined mid-turn put it after the text it already has.
          await this.publisher.publishAgentChat({
            data: {
              ...run,
              offset,
              timestamp: new Date().toISOString(),
              token,
            },
            type: 'agent:token',
          });
        }
        offset += token.length;
        continue;
      }
      const tool = {
        ...run,
        ...(event.argsSummary ? { detail: event.argsSummary } : {}),
        parameters: event.argsSummary ? { summary: event.argsSummary } : {},
        // A CLI numbers its calls from one in every turn.
        toolCallId: `${turnId}:${event.id}`,
        toolName: event.name,
      };
      if (event.type === 'tool-started') {
        await this.publisher.publishToolStart({
          ...tool,
          startedAt: new Date().toISOString(),
        });
      } else {
        await this.publisher.publishToolComplete({
          ...tool,
          creditsUsed: 0,
          durationMs: event.durationMs ?? 0,
          ...(event.error ? { error: event.error } : {}),
          ...(event.resultSummary
            ? { resultSummary: event.resultSummary }
            : {}),
          status: event.status,
        });
      }
    }
  }

  /** Settles the run on every client once the turn's reply is saved. */
  async finish(
    turn: LocalTurnRef,
    input: IAgentExternalTurnInput,
    reply: { content: string; metadata: Record<string, unknown> },
  ): Promise<void> {
    if (input.outcome === 'stopped') return this.settleStopped(turn);
    if (input.outcome === 'failed') return this.settleFailed(turn);
    await this.settle(turn, () =>
      this.publisher.publishDone({
        creditsUsed: 0,
        fullContent: reply.content,
        metadata: reply.metadata,
        runId: buildAgentLocalRunId(turn.turnId),
        threadId: turn.threadId,
        toolCalls: (input.toolCalls ?? []).map((toolCall) => ({
          creditsUsed: 0,
          durationMs: toolCall.durationMs ?? 0,
          ...(toolCall.error ? { error: toolCall.error } : {}),
          status: toolCall.status,
          toolName: toolCall.name,
        })),
        userId: turn.userId,
      }),
    );
  }

  /** Ends a turn that saved nothing, and its live view when it had one. */
  async release(
    turn: AgentTurnClaimHandle & { userId: string },
  ): Promise<boolean> {
    const { userId, ...claim } = turn;
    const { hadLiveView, isReleased } = await this.claims.releaseLocal(claim);
    if (isReleased && hadLiveView) await this.settleFailed(turn);
    return isReleased;
  }

  /**
   * Stops a turn from any client. True while its computer still has to stop it;
   * false when nothing runs any more.
   */
  async stop(
    turn: LocalTurnRef & { organizationId: string },
  ): Promise<boolean> {
    const { userId, ...claim } = turn;
    const result = await this.claims.requestStop(claim);
    if (result === 'ended') await this.settleStopped(turn);
    if (result !== 'asked') return false;
    // The computer also reads the request when it next reports in.
    await this.settle(turn, () =>
      this.publisher.publishAgentChat({
        data: {
          runId: buildAgentLocalRunId(turn.turnId),
          threadId: turn.threadId,
          userId,
        },
        type: AGENT_LOCAL_TURN_STOP_EVENT_TYPE,
      }),
    );
    return true;
  }

  private settleStopped(turn: LocalTurnRef): Promise<void> {
    return this.settleUnfinished(turn, {
      error: 'Agent run cancelled',
      event: 'cancelled',
      label: 'Agent cancelled',
      status: 'cancelled',
    });
  }

  private settleFailed(turn: LocalTurnRef): Promise<void> {
    return this.settleUnfinished(turn, {
      error: 'The local agent failed before it finished.',
      event: 'failed',
      label: 'Agent failed',
      status: 'failed',
    });
  }

  private settleUnfinished(
    turn: LocalTurnRef,
    end: {
      error: string;
      event: 'cancelled' | 'failed';
      label: string;
      status: 'cancelled' | 'failed';
    },
  ): Promise<void> {
    const { error, ...workEvent } = end;
    const run = {
      runId: buildAgentLocalRunId(turn.turnId),
      threadId: turn.threadId,
      userId: turn.userId,
    };
    return this.settle(turn, async () => {
      await this.publisher.publishWorkEvent({ ...run, ...workEvent });
      await this.publisher.publishError({ ...run, error });
    });
  }

  /** The turn is already saved or over, so a failed publish must not fail it. */
  private async settle(
    turn: LocalTurnRef,
    publish: () => Promise<void>,
  ): Promise<void> {
    try {
      await publish();
    } catch (error: unknown) {
      this.logger.warn('Local turn update could not be published', {
        error: error instanceof Error ? error.message : String(error),
        threadId: turn.threadId,
      });
    }
  }
}
