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
} from '@api/services/agent-threading/types/agent-thread.types';
import { readAgentRunRequest } from '@api/services/agent-threading/utils/agent-run-request.util';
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
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * A turn can repeat what the member's app turns read, so one that names YouTube
 * is withheld from an outside client wherever its conversation was opened.
 */
function withoutYoutube(reply: AgentTurnReply): AgentTurnReply {
  const { answer, error, questions } = reply;
  if (!isYoutubeHiddenFrom() || !namesYoutube([answer, error, questions])) {
    return reply;
  }
  return error === null
    ? { ...reply, answer: YOUTUBE_APP_ONLY_MESSAGE, questions: [] }
    : { ...reply, error: YOUTUBE_APP_ONLY_MESSAGE };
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
    const { historyBrandIds, thread } = await this.access.assertAccess(
      actor,
      threadId,
      'view',
    );
    const run = await this.prisma.workflowExecution.findFirst({
      select: { error: true, result: true, status: true },
      where: scopedWhere(organizationId, { id: runId, threadId, userId }),
    });
    const callerChannel = parseGenerationEntry(
      getActionOriginContext().generationEntry,
    )?.channel;
    const request = readAgentRunRequest(run?.result);
    // A run keeps the brand it was asked under when its thread changes brand.
    const isBrandHidden =
      historyBrandIds !== undefined &&
      request.brandId !== undefined &&
      !historyBrandIds.includes(request.brandId);
    if (!run || request.channel !== callerChannel || isBrandHidden) {
      throw new NotFoundException('Agent turn');
    }

    const base = { answer: null, error: null, questions: [], runId, threadId };
    if (run.status === WorkflowExecutionStatus.PENDING) {
      return { ...base, status: 'queued' };
    }
    if (run.status === WorkflowExecutionStatus.FAILED) {
      return withoutYoutube({
        ...base,
        error: run.error,
        status: AgentRuntimeState.FAILED,
      });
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
      .filter((question) => question.runId === runId)
      .map((question) => ({
        allowFreeText: question.allowFreeText,
        isMultiSelect: question.isMultiSelect,
        maxSelections: question.maxSelections,
        options: question.options,
        prompt: question.prompt,
        questions: question.questions,
        requestId: question.requestId,
        title: question.title,
      }));
    const status = resolveAgentRuntimeState({
      hasPendingConfirmation:
        snapshot.activeRun?.runId === runId &&
        snapshot.activeRun.status === AgentRuntimeState.AWAITING_CONFIRMATION,
      pendingInputCount: questions.length,
      workflowStatus: run.status,
    });
    return withoutYoutube({
      ...base,
      answer:
        status === AgentRuntimeState.RUNNING ? null : (reply?.content ?? null),
      questions,
      status,
    });
  }
}
