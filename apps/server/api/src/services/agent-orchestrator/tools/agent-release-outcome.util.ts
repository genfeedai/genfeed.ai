import type { AgentPublishAuditsService } from '@api/collections/agent-publish-audits/services/agent-publish-audits.service';
import { readReleaseOutcome } from '@api/collections/posts/services/post-schedule-refusal.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { type AgentAutonomyMode, ReleaseStatus } from '@genfeedai/contracts';
import type { AgentPublishPolicyResult } from '@genfeedai/contracts/api-types/contracts/agent-publish-policy.contract';
import type {
  AgentToolResult,
  IReleaseGroup,
} from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';

/** Audit the actual destinations after approval, including a partial publish-now. */
export const createAgentRelease = traced(
  'createAgentRelease',
  async (input: {
    create: () => Promise<IReleaseGroup>;
    publishNow?: (id: string) => Promise<IReleaseGroup>;
    draftOnly?: boolean;
    channels: string[];
    audit: (id: string, channels: string[]) => Promise<void>;
  }): Promise<{ release: IReleaseGroup } | { failure: AgentToolResult }> => {
    let release: IReleaseGroup | undefined;
    try {
      release = await input.create();
      if (input.draftOnly && release.status !== ReleaseStatus.DRAFT) {
        return {
          failure: {
            success: false,
            creditsUsed: 0,
            error: 'The existing release is not an unscheduled draft.',
          },
        };
      }
      if (input.publishNow) release = await input.publishNow(release.id);
    } catch (error) {
      const outcome = readReleaseOutcome(error);
      if (outcome) {
        await input.audit(outcome.releaseId, [
          ...new Set(outcome.approved.map((target) => String(target.platform))),
        ]);
        return {
          failure: {
            success: false,
            creditsUsed: 0,
            error: outcome.message,
            data: {
              releaseId: outcome.releaseId,
              postIds: outcome.approved.map((target) => target.id),
            },
          },
        };
      }
      if (!release) throw error;
      await input.audit(release.id, input.channels);
      return {
        failure: {
          success: false,
          creditsUsed: 0,
          error:
            error instanceof Error
              ? error.message
              : 'The release could not be published.',
        },
      };
    }
    await input.audit(release.id, input.channels);
    return { release };
  },
);

export const writeAgentPublishAudit = traced(
  'writeAgentPublishAudit',
  async (
    service: AgentPublishAuditsService | undefined,
    params: {
      brandId: string | null;
      channels: string[];
      ctx: ToolExecutionContext;
      policy: {
        autonomyMode: AgentAutonomyMode;
        result: AgentPublishPolicyResult;
      };
      postGroupId: string;
    },
  ): Promise<void> => {
    if (!service) {
      return;
    }
    await service.createAudit({
      workflowExecutionId: params.ctx.runId ?? null,
      agentStrategyId: params.ctx.strategyId ?? null,
      agentThreadId: params.ctx.validatedScope?.threadId ?? null,
      autonomyMode: params.policy.autonomyMode,
      brandId: params.brandId,
      channel: params.channels.join(',') || null,
      decision: params.policy.result.decision,
      organizationId: params.ctx.organizationId,
      policyName: params.policy.result.policyName,
      postGroupId: params.postGroupId,
      reason: params.policy.result.reason,
      userId: params.ctx.userId,
    });
  },
);
