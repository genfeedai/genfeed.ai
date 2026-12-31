import { getActionOriginContext } from '@api/action-origin/action-origin.context';
import {
  isYoutubeHiddenFrom,
  namesYoutube,
} from '@api/action-origin/youtube-app-only.policy';
import { AgentThreadAccessService } from '@api/collections/agent-threads/services/agent-thread-access.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { AgentThreadEngineService } from '@api/services/agent-threading/services/agent-thread-engine.service';
import type {
  AgentTurnReply,
  AgentTurnReplyQuery,
} from '@api/services/agent-threading/types/agent-turn-reply.types';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  AgentMessageRole,
  AgentRuntimeState,
  resolveAgentRuntimeState,
  YOUTUBE_APP_ONLY_MESSAGE,
} from '@genfeedai/contracts';
import { parseGenerationEntry } from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import { WorkflowExecutionStatus } from '@genfeedai/prisma';
import { readRecordOrNull } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** The thread source of a conversation opened over MCP. */
const MCP_THREAD_SOURCE = 'mcp';

/** The channel a stored turn entered through, or undefined for the app. */
function readEntryChannel(result: unknown): string | undefined {
  const inputValues = readRecordOrNull(readRecordOrNull(result)?.inputValues);
  const request = readRecordOrNull(inputValues?.request);
  return parseGenerationEntry(request?.generationEntry)?.channel;
}

/**
 * Reads one turn back for whoever started it. A turn answers only its own
 * member, and only over the channel it was sent through, so an outside client
 * cannot read a conversation the member had in the app.
 */
@Traced()
@Injectable()
export class AgentTurnReplyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AgentThreadAccessService,
    private readonly threadEngine: AgentThreadEngineService,
  ) {}

  async read(query: AgentTurnReplyQuery): Promise<AgentTurnReply> {
    const { actor, runId, threadId } = query;
    const { organizationId, userId } = actor;
    const { thread } = await this.access.assertAccess(actor, threadId, 'view');
    const run = await this.prisma.workflowExecution.findFirst({
      select: { error: true, result: true, status: true },
      where: scopedWhere(organizationId, { id: runId, threadId, userId }),
    });
    const callerChannel = parseGenerationEntry(
      getActionOriginContext().generationEntry,
    )?.channel;
    if (!run || readEntryChannel(run.result) !== callerChannel) {
      throw new NotFoundException('Agent turn');
    }

    const base = { answer: null, error: null, questions: [], runId, threadId };
    if (run.status === WorkflowExecutionStatus.PENDING) {
      return { ...base, status: 'queued' };
    }
    if (run.status === WorkflowExecutionStatus.FAILED) {
      return { ...base, error: run.error, status: AgentRuntimeState.FAILED };
    }
    if (run.status === WorkflowExecutionStatus.CANCELLED) {
      return { ...base, status: AgentRuntimeState.CANCELLED };
    }

    const [snapshot, reply] = await Promise.all([
      this.threadEngine.getSnapshot(threadId, organizationId, thread.userId),
      this.prisma.agentMessage.findFirst({
        orderBy: { createdAt: 'desc' },
        select: { content: true },
        where: scopedWhere(organizationId, {
          metadata: { equals: runId, path: ['runId'] },
          role: AgentMessageRole.ASSISTANT,
          threadId,
        }),
      }),
    ]);
    const questions = snapshot.pendingInputRequests
      .filter((request) => request.runId === runId)
      .map(({ options, prompt, requestId, title }) => ({
        options,
        prompt,
        requestId,
        title,
      }));
    const status = resolveAgentRuntimeState({
      hasPendingConfirmation:
        snapshot.activeRun?.runId === runId &&
        snapshot.activeRun.status === AgentRuntimeState.AWAITING_CONFIRMATION,
      pendingInputCount: questions.length,
      workflowStatus: run.status,
    });
    const found = {
      ...base,
      answer:
        status === AgentRuntimeState.RUNNING ? null : (reply?.content ?? null),
      questions,
      status,
    };
    // A conversation from the app can hold YouTube data the turn repeats. One
    // opened over MCP never had any.
    return isYoutubeHiddenFrom() &&
      thread.source !== MCP_THREAD_SOURCE &&
      namesYoutube([found.answer, questions])
      ? { ...found, answer: YOUTUBE_APP_ONLY_MESSAGE, questions: [] }
      : found;
  }
}
