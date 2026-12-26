import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import { AgentGenerationCostToolHandler } from '@api/services/agent-orchestrator/tools/agent-generation-cost-tool-handler.service';
import { AgentGenerationSettingsToolHandler } from '@api/services/agent-orchestrator/tools/agent-generation-settings-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentVoiceToolHandler } from '@api/services/agent-orchestrator/tools/agent-voice-tool-handler.service';
import { MEDIA_GENERATION_TYPES } from '@genfeedai/actions';
import {
  getHeyGenAvatarEngine,
  HEYGEN_AVATAR_6_DEFAULT_RESOLUTION,
  HEYGEN_AVATAR_6_RESOLUTIONS,
  isHeyGenAvatar6Engine,
} from '@genfeedai/contracts/constants';
import type {
  AgentToolResult,
  CallableGenerationModelType,
} from '@genfeedai/contracts/interfaces';
import { AgentGenerationQuoteUnavailableReason as Reason } from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

const GENERATION_OPTION_TYPES: readonly string[] = [
  ...MEDIA_GENERATION_TYPES,
  'image-edit',
];

function isCallableType(type: string): type is CallableGenerationModelType {
  return (
    type === 'image' ||
    type === 'image-edit' ||
    type === 'video' ||
    type === 'voice' ||
    type === 'music'
  );
}

const VISUAL_TYPES: ReadonlySet<unknown> = new Set([
  'image',
  'image-edit',
  'video',
]);

/** The model the estimate priced, which the router may have picked. */
function pricedModelKey(cost: unknown): string | undefined {
  if (!isRecord(cost) || !isRecord(cost.estimate)) return undefined;
  const { modelKey } = cost.estimate;
  return typeof modelKey === 'string' && modelKey ? modelKey : undefined;
}

/**
 * `get_generation_options` reads what generation can do now: the account's
 * callable model keys always, the effective settings always, and the Studio
 * credit estimate plus balance when a `type` is given.
 */
@Traced()
@Injectable()
export class AgentGenerationOptionsToolHandler {
  constructor(
    private readonly settings: AgentGenerationSettingsToolHandler,
    private readonly cost: AgentGenerationCostToolHandler,
    private readonly models: ModelRegistrationService,
    private readonly voices: AgentVoiceToolHandler,
    private readonly avatarBilling: AvatarVideoBillingService,
  ) {}

  private async avatarEstimate(
    params: Record<string, unknown>,
    organizationId: string,
  ) {
    const unavailable = (
      unavailableReason: Reason,
      unavailableDetail: string,
    ) => ({
      status: 'unavailable' as const,
      credits: null,
      unavailableReason,
      unavailableDetail,
    });
    const { modelKey, duration, outputs } = params;
    const resolution = HEYGEN_AVATAR_6_RESOLUTIONS.find(
      (value) =>
        value ===
        (params.resolution === undefined
          ? HEYGEN_AVATAR_6_DEFAULT_RESOLUTION
          : params.resolution),
    );
    if (
      typeof modelKey !== 'string' ||
      !modelKey ||
      typeof duration !== 'number' ||
      duration <= 0 ||
      !Number.isSafeInteger(Math.ceil(duration))
    )
      return unavailable(
        Reason.INSUFFICIENT_INPUT,
        'Supply an avatar model key and positive audio duration in seconds.',
      );
    if (!resolution || (outputs !== undefined && outputs !== 1))
      return unavailable(
        Reason.MISSING_SETTING,
        'Quote one avatar render at 1080p or 2k.',
      );
    const engine = getHeyGenAvatarEngine(modelKey);
    const unsupported = unavailable(
      Reason.MODEL_UNAVAILABLE,
      'Select an enabled HeyGen Avatar 6 or Avatar 6 Turbo engine.',
    );
    if (!isHeyGenAvatar6Engine(engine)) return unsupported;
    try {
      await this.models.validateModelForOrg(modelKey, organizationId);
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      )
        return unsupported;
      throw error;
    }
    const estimatedSeconds = Math.ceil(duration);
    try {
      const quote = await this.avatarBilling.quoteCatalogRender(
        { modelKey, resolution, engine },
        estimatedSeconds,
        organizationId,
      );
      return {
        ...quote,
        estimatedSeconds,
        modelKey,
        resolution,
        status: 'estimated' as const,
        provider: 'heygen',
        billingBasis:
          'Final billing uses rendered duration. Each aspect ratio is a separate render.',
      };
    } catch (error) {
      if (error instanceof BadRequestException)
        return unavailable(
          Reason.MISSING_SETTING,
          'HeyGen connection unavailable for this organization.',
        );
      if (error instanceof ServiceUnavailableException)
        return unavailable(
          Reason.PRICING_UNRESOLVED,
          'Reviewed HeyGen pricing unavailable.',
        );
      throw error;
    }
  }

  async execute(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const { type } = params;
    if (
      type !== undefined &&
      type !== null &&
      (typeof type !== 'string' || !GENERATION_OPTION_TYPES.includes(type))
    ) {
      throw new BadRequestException(
        `type must be one of: ${GENERATION_OPTION_TYPES.join(', ')}`,
      );
    }

    if (type === 'avatar') {
      const settings = await this.settings.get(params, ctx);
      const [balance, estimate] = await Promise.all([
        this.cost.readBalance(ctx),
        this.avatarEstimate(params, ctx.organizationId),
      ]);
      return {
        creditsUsed: 0,
        data: {
          cost: { balance, estimate },
          settings: settings.data,
          models:
            estimate.status === 'estimated'
              ? [{ key: estimate.modelKey, type }]
              : [],
        },
        success: true,
      };
    }

    const category =
      typeof type === 'string' && isCallableType(type) ? type : undefined;
    const [settings, callableModels] = await Promise.all([
      this.settings.get(params, ctx),
      this.models.listCallableGenerationModels(ctx.organizationId, category),
    ]);
    if (type === undefined || type === null) {
      return {
        creditsUsed: 0,
        data: { models: callableModels, settings: settings.data },
        success: true,
      };
    }

    const cost = await this.cost.execute(params, ctx);
    // Voice generation is not routed by model key, so the useful options are
    // the organization's own saved voices.
    const voices =
      type === 'voice' ? await this.voices.summarize(params, ctx) : undefined;
    const pricedKey = pricedModelKey(cost.data) ?? params.modelKey;
    const samples =
      typeof pricedKey === 'string' && VISUAL_TYPES.has(type)
        ? await this.models.listPublicModelSamples(pricedKey)
        : [];
    return {
      creditsUsed: 0,
      data: {
        cost: cost.data,
        models: callableModels,
        ...(samples.length ? { samples } : {}),
        settings: settings.data,
        ...(voices ?? {}),
      },
      success: true,
    };
  }
}
