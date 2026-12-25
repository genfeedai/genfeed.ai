import {
  PersistedVideoGenerationException,
  readPersistedVideoIngredientIds,
} from '@api/helpers/exceptions/persisted-video-generation/persisted-video-generation.exception';
import { readHttpExceptionDetail } from '@api/helpers/utils/error-response/http-exception-detail.util';
import type { AgentOnboardingToolHandler } from '@api/services/agent-orchestrator/tools/agent-onboarding-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { IngredientCategory, Status } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createLibraryAssetRoute,
} from '@genfeedai/contracts/constants';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';

/**
 * What a caller is told when the video endpoint throws. A failure after the
 * job row exists carries the job's id: without it the caller retries and a
 * second job is billed.
 */
export function describeVideoGenerationFailure(error: unknown): {
  assetId?: string;
  error: string;
  status: Status;
} {
  const message = readHttpExceptionDetail(error) || 'Video generation failed';
  const [assetId] = readPersistedVideoIngredientIds(error);
  if (!assetId) return { error: message, status: Status.PROCESSING };
  if (
    error instanceof PersistedVideoGenerationException &&
    error.isFailureConfirmed
  )
    return {
      assetId,
      error: `${message}${message.endsWith('.') ? '' : '.'} The video job ${assetId} failed and will not finish.`,
      status: Status.FAILED,
    };
  return {
    assetId,
    error: `${message}. The video job ${assetId} was created and may still finish. Check it with check_job before retrying: a retry can create and bill a second job.`,
    status: Status.PROCESSING,
  };
}

/**
 * Marks the first-image or first-video mission and reads the next onboarding
 * steps. The asset is already created and billed when this runs, so a failure
 * here is logged and dropped: it must never replace the result.
 */
export const completeFirstMediaMission = traced(
  'completeFirstMediaMission',
  async (
    onboarding: Pick<
      AgentOnboardingToolHandler,
      'checkOnboardingStatus' | 'completeJourneyMission'
    >,
    logger: Pick<LoggerService, 'error'>,
    ctx: ToolExecutionContext,
    missionId: 'generate_first_image' | 'generate_first_video',
  ): Promise<AgentToolResult['nextActions']> => {
    try {
      await onboarding.completeJourneyMission(ctx, missionId);
      return (await onboarding.checkOnboardingStatus(ctx)).nextActions;
    } catch (error) {
      logger.error(
        `Onboarding update after ${missionId} failed for org=${ctx.organizationId}`,
        error,
      );
      return undefined;
    }
  },
);

/** A generation that created no usable result, shown as a "not ready" card. */
export function buildMediaGenerationIncompleteResult(params: {
  assetKind: 'image' | 'video';
  assetId?: string;
  error: string;
  promptPreview: string;
  status: string;
}): AgentToolResult {
  const assetLabel = params.assetKind === 'video' ? 'Video' : 'Image';
  const category =
    params.assetKind === 'video'
      ? IngredientCategory.VIDEO
      : IngredientCategory.IMAGE;

  return {
    creditsUsed: 0,
    data: {
      ...(params.assetId ? { id: params.assetId } : {}),
      status: params.status,
    },
    error: params.error,
    isBillingDelegated: true,
    nextActions: [
      {
        ...(params.assetId
          ? { assetId: params.assetId, assetKind: params.assetKind }
          : {}),
        id: `${params.assetKind}-gen-incomplete-${Date.now()}`,
        primaryCta: params.assetId
          ? {
              href: createLibraryAssetRoute(category, params.assetId),
              label: 'View Library',
            }
          : { href: APP_ROUTES.LIBRARY.ASSETS, label: 'Open Library' },
        status: 'failed',
        summaryText: `${assetLabel} was not ready: "${params.promptPreview}". ${params.error}`,
        title: `${assetLabel} not ready`,
        type: 'completion_summary_card',
      },
    ],
    success: false,
  };
}
