import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import type { TurboRunService } from '@api/services/turbo-run/turbo-run.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';

interface HandoffDraftToApprovalsInput {
  brandId: string | undefined;
  caption: string;
  ctx: ToolExecutionContext;
  idempotencyKey: string;
  ingredientId?: string;
  label?: string;
  logger?: LoggerService;
  platform?: string;
  postId: string;
  prompt?: string;
  turboRunService?: TurboRunService;
}

/**
 * Hands a newly created passive draft (`Post`) off to Publishing > Approvals
 * via a manual-review TurboRun, linking the canonical `postId` without
 * creating a duplicate post. Failures are logged and swallowed so a completed
 * draft is never lost.
 */
export const handoffDraftToApprovals = traced(
  'agent.handoffDraftToApprovals',
  async function handoffDraftToApprovals(
    input: HandoffDraftToApprovalsInput,
  ): Promise<string | undefined> {
    const {
      brandId,
      caption,
      ctx,
      idempotencyKey,
      ingredientId,
      label,
      logger,
      platform,
      postId,
      prompt,
      turboRunService,
    } = input;
    if (!brandId || !turboRunService) {
      return undefined;
    }

    try {
      const reviewBatch = await turboRunService.createManualReviewTurboRun(
        {
          brandId,
          items: [
            {
              caption,
              format: 'post',
              ...(ingredientId ? { ingredientId } : {}),
              ...(label ? { label: label.slice(0, 200) } : {}),
              ...(platform ? { platform } : {}),
              postId,
              ...(prompt ? { prompt } : {}),
              ...(ctx.runId ? { workflowExecutionId: ctx.runId } : {}),
            },
          ],
        },
        ctx.userId,
        ctx.organizationId,
        idempotencyKey,
      );
      return reviewBatch.id;
    } catch (error: unknown) {
      logger?.warn('Failed to hand off draft to Publishing Approvals', {
        brandId,
        error,
        idempotencyKey,
        organizationId: ctx.organizationId,
        postId,
      });
      return undefined;
    }
  },
);
