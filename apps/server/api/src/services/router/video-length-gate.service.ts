import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { readMediaReferenceStrings } from '@api/services/agent-orchestrator/tools/agent-media-generation-references';
import {
  readRequestedMediaModel,
  resolveAgentVideoModel,
} from '@api/services/agent-orchestrator/tools/agent-media-model.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { readOptionalString } from '@api/services/agent-orchestrator/tools/agent-tool-parameter-readers';
import { resolveAgentVideoPriority } from '@api/services/agent-orchestrator/tools/agent-video-priority.util';
import { MediaTaskModelService } from '@api/services/router/media-task-model.service';
import { RouterService } from '@api/services/router/router.service';
import { VideoLengthUnavailableException } from '@api/services/router/video-length-unavailable.exception';
import { ModelCategory } from '@genfeedai/contracts';
import {
  DEFAULT_AGENT_VIDEO_DURATION_SECONDS,
  getModelDurationsForResolution,
} from '@genfeedai/contracts/constants';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const PLAN_CLIPS =
  'Plan it as several clips instead: call generate_media(action=plan_video) with the full length, show the plan, and render it with generate_media(action=start_video) once the person approves it.';

/**
 * Refuses a single clip longer than the model can make, before a card, a quote
 * or a hold exists. Providers round a length to one they offer, so without this
 * a 60-second request comes back as a shorter video. Only a length somebody
 * named is checked: the one the agent fills in may still round.
 */
@Traced()
@Injectable()
export class VideoLengthGateService {
  constructor(
    private readonly mediaTaskModel: MediaTaskModelService,
    private readonly router: RouterService,
    private readonly moduleAccess: OrganizationModuleAccessService,
  ) {}

  /** The refusal for a clip that is too long, or null to go on. */
  async refusal(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult | null> {
    if (readOptionalString(params.sourceVideoId)) return null;
    const seconds =
      ctx.generationSettings?.duration ||
      (typeof params.duration === 'number' ? params.duration : undefined);
    if (!seconds) return null;

    const endFrame = readOptionalString(params.endFrame);
    const references = [
      readOptionalString(params.imageUrl) ?? ctx.attachmentUrls?.[0],
      ...readMediaReferenceStrings(params.references, 10),
    ];
    const resolution = readOptionalString(params.resolution);
    const modelKey = await resolveAgentVideoModel(
      this.mediaTaskModel,
      ctx,
      readRequestedMediaModel(ctx, params),
      { endFrame, references },
    );
    const limit = modelKey
      ? this.longestOfModel(modelKey, resolution, seconds)
      : await this.longestOfAuto(params, ctx, {
          hasEndFrame: Boolean(endFrame),
          hasImageInput: references.some(Boolean),
          resolution,
          seconds,
        });
    if (limit === null) return null;

    const canPlan = await this.moduleAccess.canStartWork(
      ctx.organizationId,
      'storyboard',
    );
    const subject = modelKey
      ? `${modelKey} makes clips of up to ${limit} seconds`
      : `The longest single clip available is ${limit} seconds`;
    const shorter = `${limit} seconds or less${modelKey ? ', or the model "auto", which looks for one that reaches the length' : ''}`;
    return {
      creditsUsed: 0,
      error: `${subject}, and ${seconds} seconds were requested. Nothing was made or charged. ${
        canPlan ? `${PLAN_CLIPS} Or offer ${shorter}.` : `Offer ${shorter}.`
      } Never shorten it without telling the person.`,
      success: false,
    };
  }

  /** The model's longest clip when it falls short, or null when it reaches. */
  private longestOfModel(
    modelKey: string,
    resolution: string | undefined,
    seconds: number,
  ): number | null {
    const durations = getModelDurationsForResolution(modelKey, resolution);
    // No known lengths is no known limit.
    if (durations.length === 0) return null;
    const longest = Math.max(...durations);
    return longest < seconds ? longest : null;
  }

  /** Asks the router itself, so the gate and the run read the same models. */
  private async longestOfAuto(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
    clip: {
      hasEndFrame: boolean;
      hasImageInput: boolean;
      resolution: string | undefined;
      seconds: number;
    },
  ): Promise<number | null> {
    if (clip.seconds <= DEFAULT_AGENT_VIDEO_DURATION_SECONDS) return null;
    try {
      await this.router.selectModel({
        category: ModelCategory.VIDEO,
        duration: clip.seconds,
        hasImageInput: clip.hasImageInput,
        organizationId: ctx.organizationId,
        prioritize: resolveAgentVideoPriority(ctx),
        prompt: readOptionalString(params.prompt) ?? '',
        requiresEndFrame: clip.hasEndFrame,
        resolution: clip.resolution,
      });
      return null;
    } catch (error) {
      // Any other failure belongs to the run, which reports it in full.
      return error instanceof VideoLengthUnavailableException
        ? error.longestSeconds
        : null;
    }
  }
}
