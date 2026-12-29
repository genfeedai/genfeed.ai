import { isImageToVideoRequest } from '@api/helpers/utils/generation-defaults/generation-defaults.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import type {
  MediaTask,
  MediaTaskModelService,
} from '@api/services/router/media-task-model.service';
import { MODEL_OUTPUT_CAPABILITIES } from '@genfeedai/contracts/constants';
import { getVideoResolutionsByModel } from '@genfeedai/helpers/media/video-resolution/video-resolution.helper';
import { isAutoStudioModelKey } from '@genfeedai/pricing';
import { traced } from '@libs/tracing/traced';

/**
 * The model the user or their approval chose for this call, or `auto`. An
 * approved generation that named no model runs the one the approval froze, so
 * it is neither resolved again nor priced differently.
 */
export function readRequestedMediaModel(
  ctx: ToolExecutionContext,
  params: Record<string, unknown>,
): string | undefined {
  const model = typeof params.model === 'string' ? params.model.trim() : '';
  return (
    ctx.generationSettings?.model ??
    (model || undefined) ??
    ctx.generationModelOverride ??
    ctx.approvedGenerationQuote?.model
  );
}

/**
 * The resolution an approved video was priced at. The run must ask for it: Auto
 * can choose one that is not the model's default, and the approval refuses a
 * different price. Undefined when the model takes no choice of resolution.
 */
export function readApprovedVideoResolution(
  ctx: ToolExecutionContext,
): string | undefined {
  const quote = ctx.approvedGenerationQuote;
  const approved = quote?.quantities.selectors?.resolution;
  if (
    quote?.provider === 'replicate' &&
    !(quote.model in MODEL_OUTPUT_CAPABILITIES) &&
    typeof approved === 'string'
  )
    return approved;
  return quote
    ? getVideoResolutionsByModel(quote.model).find(
        ({ value }) => value === approved,
      )?.value
    : undefined;
}

/**
 * The member whose own default models apply to this call. Proactive, strategy
 * and scheduled runs act for the brand, so they follow no one's own choice.
 */
export function interactiveUserId(
  ctx: ToolExecutionContext,
): string | undefined {
  return ctx.isProactive ||
    ctx.strategyId ||
    ctx.scheduledFireJobId ||
    ctx.isWorkflowScoped
    ? undefined
    : ctx.userId;
}

/**
 * The model to send for a media task: the requested one, or else the one picked
 * in the conversation or saved as a default. Undefined means Auto, so the
 * router picks.
 */
export const resolveAgentMediaModel = traced(
  'resolveAgentMediaModel',
  async (
    mediaTaskModel: MediaTaskModelService,
    task: MediaTask,
    ctx: ToolExecutionContext,
    requested: string | undefined,
    hasImageInput = false,
  ): Promise<string | undefined> => {
    if (!requested)
      return mediaTaskModel.savedDefault(task, {
        brandId: ctx.brandId,
        hasImageInput,
        organizationId: ctx.organizationId,
        threadId: ctx.threadId,
        userId: interactiveUserId(ctx),
      });
    return isAutoStudioModelKey(requested.toLowerCase())
      ? undefined
      : requested;
  },
);

/**
 * The same for a clip: one with a start frame uses the image-to-video default.
 * Editing a clip needs its own model, so no saved default applies there.
 */
export const resolveAgentVideoModel = traced(
  'resolveAgentVideoModel',
  async (
    mediaTaskModel: MediaTaskModelService,
    ctx: ToolExecutionContext,
    requested: string | undefined,
    clip: {
      endFrame?: string;
      references: (string | undefined)[];
      sourceVideoId?: string;
    },
  ): Promise<string | undefined> => {
    if (clip.sourceVideoId) return requested;
    const isImageToVideo = isImageToVideoRequest({
      endFrame: clip.endFrame,
      references: clip.references.filter(Boolean),
    });
    return resolveAgentMediaModel(
      mediaTaskModel,
      isImageToVideo ? 'image-to-video' : 'video',
      ctx,
      requested,
    );
  },
);
