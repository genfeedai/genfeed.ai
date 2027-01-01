import { AGENT_CONVERSATION_WORKFLOW_IDS } from '@api/collections/workflows/services/agent-runtime-workflow-definitions';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { AgentThreadSnapshotDocument } from '@api/services/agent-threading/schemas/agent-thread-snapshot.schema';
import type {
  AgentRunChange,
  AgentRunNews,
} from '@api/services/agent-threading/types/agent-run-wake.types';
import { readAgentRunRequest } from '@api/services/agent-threading/utils/agent-run-request.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { GenerationEntryChannel } from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

function findAwaitingPlan({
  latestProposedPlan: plan,
}: AgentThreadSnapshotDocument) {
  return plan?.awaitingApproval ? plan : undefined;
}

/** What the run's agent has to hear about this event, if anything. */
function readRunNews(
  { after, before }: AgentRunChange,
  runId: string,
): AgentRunNews | null {
  const known = new Set(
    (before.pendingInputRequests ?? []).map((request) => request.requestId),
  );
  const questions = (after.pendingInputRequests ?? []).filter(
    (request) => request.runId === runId,
  );
  const asked = questions.find((request) => !known.has(request.requestId));
  if (asked) {
    return { key: `question/${asked.requestId}`, status: 'awaiting_input' };
  }
  const plan = findAwaitingPlan(after);
  if (plan && !findAwaitingPlan(before)) {
    // A plan that was sent back waits again under the same id.
    return {
      key: `approval/${plan.id}/${plan.updatedAt}`,
      status: 'awaiting_confirmation',
    };
  }
  const status = after.activeRun?.status;
  const hasMoved =
    before.activeRun?.runId !== runId || before.activeRun.status !== status;
  if (!hasMoved) return null;
  if (status === 'failed') return { key: 'failed', status: 'failed' };
  // A turn that ends on a question or a plan is waiting, not finished.
  return status === 'completed' && questions.length === 0 && !plan
    ? { key: 'completed', status: 'completed' }
    : null;
}

/**
 * Wakes a member's own agent when a run it started over MCP finishes, fails or
 * waits for an answer. Runs started in the app wake nobody.
 */
@Traced()
@Injectable()
export class AgentRunWakeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly logger: LoggerService,
  ) {}

  /** Best-effort: a failed wake must never fail the event being recorded. */
  async wakeIfNeeded(change: AgentRunChange): Promise<void> {
    const { organizationId, threadId } = change;
    const runId = change.after.activeRun?.runId;
    const news = runId ? readRunNews(change, runId) : null;
    if (!runId || !news) return;
    try {
      const run = await this.prisma.workflowExecution.findFirst({
        select: { userId: true },
        where: scopedWhere(organizationId, {
          canonicalId: { in: [...AGENT_CONVERSATION_WORKFLOW_IDS] },
          id: runId,
          threadId,
        }),
      });
      if (!run) return;
      const target = await this.prisma.agentWakeTarget.findFirst({
        select: { id: true },
        where: scopedWhere(organizationId, { userId: run.userId }),
      });
      if (!target) return;
      // The stored input is large, so it is read only for a connected agent.
      const stored = await this.prisma.workflowExecution.findFirst({
        select: { result: true },
        where: scopedWhere(organizationId, { id: runId }),
      });
      if (
        readAgentRunRequest(stored?.result).channel !==
        GenerationEntryChannel.MCP
      ) {
        return;
      }
      await this.activityRecorder.wakeAgent({
        deduplicationKey: `agent-wake/${runId}/${news.key}`,
        organizationId,
        runId,
        status: news.status,
        threadId,
        userId: run.userId,
      });
    } catch (error: unknown) {
      this.logger.warn('Agent wake could not be recorded', {
        error: error instanceof Error ? error.message : String(error),
        service: AgentRunWakeService.name,
        threadId,
      });
    }
  }
}
