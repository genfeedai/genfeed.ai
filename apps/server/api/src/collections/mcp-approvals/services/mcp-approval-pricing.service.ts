import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type {
  AvatarApprovalEstimate,
  McpApprovalPricingEvidence,
} from '@api/collections/mcp-approvals/schemas/mcp-approval-pricing.schema';
import { AVATAR_SPEECH_CHARACTERS_PER_SECOND } from '@api/collections/videos/services/avatar-video-duration.util';
import { AvatarVideoGenerationService } from '@api/collections/videos/services/avatar-video-generation.service';
import { resolveSourceVideoEdit } from '@api/collections/videos/services/source-video-edit.util';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import { buildIdentityAvatarVideoBody } from '@api/services/agent-orchestrator/tools/agent-identity-avatar-body.util';
import { interactiveUserId } from '@api/services/agent-orchestrator/tools/agent-media-model.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { ByokService } from '@api/services/byok/byok.service';
import { resolveModelByokProvider } from '@api/services/byok/byok-provider-map.util';
import { runVideoGenerationBrief } from '@api/services/generation-brief';
import {
  AgentGenerationEstimateService,
  type PreparedAgentGenerationQuote,
} from '@api/services/router/agent-generation-estimate.service';
import { RouterService } from '@api/services/router/router.service';
import { VideoLengthGateService } from '@api/services/router/video-length-gate.service';
import { ModelCategory, RouterPriority } from '@genfeedai/contracts';
import {
  DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
  DEFAULT_AGENT_VIDEO_ASPECT_RATIO,
  DEFAULT_AGENT_VIDEO_DURATION_SECONDS,
  GENERATE_CONTENT_TEXT_CREDITS,
  resolveAgentGenerationDimensions,
} from '@genfeedai/contracts/constants';
import {
  type AgentGenerationQuote,
  AgentGenerationQuoteUnavailableReason,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';

const QUOTE_UNAVAILABLE =
  'A model-specific quote is unavailable. Select a supported model and complete its generation settings before requesting approval.';

const UNAVAILABLE_REASON_DETAIL: Partial<
  Record<AgentGenerationQuoteUnavailableReason, string>
> = {
  [AgentGenerationQuoteUnavailableReason.MODEL_UNAVAILABLE]:
    'The model is not enabled for this organization. Pick another key from get_generation_options.',
  [AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED]:
    'The model has no reviewed price for these settings. Set resolution or quality explicitly, or pick another model.',
};

/** Why a quote is unavailable, in words that name the input to change. */
function describeUnavailable(quote: PreparedAgentGenerationQuote | null) {
  const detail =
    quote?.unavailableDetail ??
    (quote?.unavailableReason
      ? UNAVAILABLE_REASON_DETAIL[quote.unavailableReason]
      : undefined);
  return detail
    ? `A model-specific quote is unavailable: ${detail}`
    : QUOTE_UNAVAILABLE;
}

/** Approval prices are read-only quotes of the concrete Agent request. */
@Traced()
@Injectable()
export class McpApprovalPricingService {
  constructor(
    private readonly estimate: AgentGenerationEstimateService,
    private readonly ingredients: IngredientsService,
    private readonly router: RouterService,
    private readonly videoLength: VideoLengthGateService,
    @Optional() private readonly byok?: ByokService,
    @Optional() private readonly avatars?: AvatarVideoGenerationService,
  ) {}

  async prepare(
    toolName: string,
    args: Record<string, unknown>,
    context: ToolExecutionContext,
  ): Promise<McpApprovalPricingEvidence | AvatarApprovalEstimate | null> {
    if (toolName === 'generate' && args.type === 'avatar')
      return this.prepareAvatar(args, context);
    if (
      toolName !== 'generate' ||
      (args.type !== 'image' && args.type !== 'video')
    )
      return null;
    const quote = await this.quote(toolName, args, context);
    if (
      !quote?.isAvailable ||
      !quote.snapshot ||
      !quote.modelKey ||
      quote.snapshot.modelKey !== quote.modelKey ||
      quote.credits !== quote.snapshot.credits
    ) {
      throw new BadRequestException(describeUnavailable(quote));
    }
    const provider = resolveModelByokProvider(
      quote.modelKey,
      quote.snapshot.provider,
    );
    const isByok =
      provider && this.byok
        ? Boolean(
            await this.byok.resolveApiKey(context.organizationId, provider),
          )
        : false;
    const { quotedAt: _quotedAt, ...identity } = quote.snapshot;
    return {
      version: 1,
      credits: isByok ? 0 : quote.snapshot.credits,
      billingMode: isByok ? 'byok' : 'credits',
      pricingHash: quoteSnapshotHash(identity),
      snapshot: quote.snapshot,
    };
  }

  private async prepareAvatar(
    args: Record<string, unknown>,
    context: ToolExecutionContext,
  ): Promise<AvatarApprovalEstimate> {
    if (!this.avatars) throw new BadRequestException(QUOTE_UNAVAILABLE);
    const audioIngredientId = this.string(args.audioIngredientId);
    const topic = !audioIngredientId && args.isVerbatim !== true;
    // The short-form writer has no fixed default length. Quote a 30-second
    // spoken sample through the same speech meter without drafting a script.
    const text = topic
      ? 'x'.repeat(30 * AVATAR_SPEECH_CHARACTERS_PER_SECOND)
      : (this.string(args.prompt) ?? '');
    const quote = await this.avatars.quote(
      {
        ...buildIdentityAvatarVideoBody(text, args, context),
        text,
        photoIngredientId: this.string(args.photoIngredientId),
        audioIngredientId,
        model: this.string(args.model),
      },
      {
        organizationId: context.organizationId,
        userId: context.userId,
        brandId: this.string(args.brandId) ?? context.brandId,
        threadId: context.threadId,
      },
    );
    const scriptCredits = topic ? GENERATE_CONTENT_TEXT_CREDITS : 0;
    const estimate = {
      version: 2 as const,
      kind: 'avatar' as const,
      billingMode: quote.billingMode,
      credits: quote.credits + scriptCredits,
      estimatedSeconds: quote.estimatedSeconds,
      modelKey: quote.modelKey,
      scriptCredits,
    };
    return { ...estimate, pricingHash: quoteSnapshotHash(estimate) };
  }

  async quote(
    toolName: string,
    args: Record<string, unknown>,
    context: ToolExecutionContext,
  ): Promise<PreparedAgentGenerationQuote | null> {
    if (toolName !== 'generate') return null;
    if (args.type !== 'image' && args.type !== 'video') {
      return this.unavailable('Only image and video generation are quoted.');
    }
    const video = args.type === 'video';
    const requested =
      context.generationSettings?.model ??
      this.string(args.model) ??
      context.generationModelOverride;
    const isRouted = !requested || requested === 'auto' || requested === 'Auto';
    const prompt =
      this.string(args.prompt) ??
      this.string(args.description) ??
      this.string(args.text);
    // A request that names no model is frozen here: the saved default or the
    // router's pick is resolved now, the
    // snapshot records it, and the approved execution is pinned to that model
    // rather than routing again.
    const aspectRatio =
      context.generationSettings?.aspectRatio ||
      this.string(args.aspectRatio) ||
      (video
        ? DEFAULT_AGENT_VIDEO_ASPECT_RATIO
        : DEFAULT_AGENT_IMAGE_ASPECT_RATIO);
    const dimensions = resolveAgentGenerationDimensions(aspectRatio);
    const rawOutputs = context.generationSettings?.outputs ?? args.outputs;
    const outputs =
      !video && typeof rawOutputs === 'number' && Number.isFinite(rawOutputs)
        ? Math.min(8, Math.max(1, Math.round(rawOutputs)))
        : 1;
    if (args.sourceVideoId !== undefined)
      return this.quoteSourceVideoEdit(args, context, {
        isRouted,
        isVideo: video,
        prompt,
        requested,
      });
    // A video tariff can bill reference media (duration, tokens), and its
    // quantities come only from trusted media resolution, so video requests
    // with any reference input stay unquotable. An image tariff bills the
    // output alone: admission prices an image without its references, so the
    // consent quote is the same figure. Dispatch re-prices the prepared
    // request and rejects a frozen quote that no longer matches.
    if (
      video &&
      (args.references ||
        args.characterHandles ||
        args.videoReferences ||
        args.audioUrl ||
        args.imageUrl ||
        args.endFrame ||
        context.attachmentUrls?.length)
    ) {
      return this.unavailable(
        'Video with reference media cannot be quoted yet. Remove references, characterHandles, imageUrl, endFrame, audioUrl and videoReferences, or generate in Studio.',
      );
    }
    if (!video && (args.videoReferences || args.audioUrl || args.endFrame)) {
      return this.unavailable(
        'videoReferences, audioUrl and endFrame apply to video only; remove them from an image request.',
      );
    }
    const tooLong = video
      ? await this.videoLength.refusal(args, context)
      : null;
    if (tooLong?.error) return this.unavailable(tooLong.error);
    const quote = await this.estimate.estimateWithSnapshot({
      // Execution resolves the brand the same way: an explicit brandId wins.
      brandId: this.string(args.brandId) ?? context.brandId,
      organizationId: context.organizationId,
      userId: interactiveUserId(context),
      threadId: context.threadId,
      hasImageInput: Boolean(
        args.imageUrl ||
          args.references ||
          args.characterHandles ||
          context.attachmentUrls?.length,
      ),
      category: args.type,
      ...(isRouted
        ? {
            ...(requested ? { autoSelectModel: true } : {}),
            prioritize: context.generationPriority || RouterPriority.QUALITY,
            prompt,
            ...(video ? { speech: this.speech(args) } : {}),
          }
        : { modelKey: requested }),
      aspectRatio,
      dimensions,
      outputs,
      duration: video
        ? context.generationSettings?.duration ||
          (typeof args.duration === 'number' ? args.duration : undefined) ||
          DEFAULT_AGENT_VIDEO_DURATION_SECONDS
        : undefined,
      resolution: video
        ? this.string(args.resolution)
        : (context.generationSettings?.resolution ??
          this.string(args.resolution)),
    });
    return isRouted &&
      !prompt &&
      quote.unavailableReason ===
        AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT
      ? this.unavailable(
          'No model was selected and there is no prompt to route from. Pass model with a key from get_generation_options, or a prompt.',
        )
      : quote;
  }

  /** Prices an edit of an owned Library video; the edit's own media sets the billable quantities. */
  private async quoteSourceVideoEdit(
    args: Record<string, unknown>,
    context: ToolExecutionContext,
    request: {
      isRouted: boolean;
      isVideo: boolean;
      prompt: string | undefined;
      requested: string | null | undefined;
    },
  ): Promise<PreparedAgentGenerationQuote | null> {
    const { isRouted, isVideo: video, prompt, requested } = request;
    // Execution resolves the brand the same way: an explicit brandId wins.
    const brandId = this.string(args.brandId) ?? context.brandId;
    if (
      !video ||
      typeof args.sourceVideoId !== 'string' ||
      !args.sourceVideoId.trim() ||
      !brandId
    )
      return this.unavailable(
        'Source-video edits require an owned Library video and a brand.',
      );
    if (
      args.imageUrl ||
      args.audioUrl ||
      args.characterHandles ||
      context.attachmentUrls?.length
    )
      return this.unavailable(
        'For a source-video edit, use owned Library image ids in references for identity; remove imageUrl, audioUrl, characterHandles and attachments.',
      );
    const readIds = (value: unknown): string[] => {
      if (value === undefined) return [];
      if (
        !Array.isArray(value) ||
        !value.every(
          (id): id is string => typeof id === 'string' && id.length > 0,
        )
      )
        throw new BadRequestException('References must be Library asset ids.');
      return value;
    };
    const references = readIds(args.references);
    const videoReferences = readIds(args.videoReferences);
    // The pick is frozen in the snapshot and the approved edit runs on it.
    const model =
      isRouted || !requested
        ? (
            await this.router.selectModel({
              category: ModelCategory.VIDEO,
              hasImageInput: Boolean(references?.length),
              organizationId: context.organizationId,
              prioritize: context.generationPriority || RouterPriority.QUALITY,
              prompt: prompt ?? '',
              requiresSourceVideoEdit: true,
              resolution: this.string(args.resolution),
              task: 'edit',
            })
          ).selectedModel
        : requested;
    const edit = await resolveSourceVideoEdit(this.ingredients, {
      organizationId: context.organizationId,
      brandId,
      model,
      dto: {
        sourceVideoId: args.sourceVideoId,
        references,
        videoReferences,
        endFrame: this.string(args.endFrame),
        isDraft: args.isDraft === true,
      },
    });
    const compiled = runVideoGenerationBrief({
      sourceVideo: edit.sourceVideo,
      model,
      objective: prompt || 'Edit the source video',
      surface: 'studio',
      fidelityMode: 'off',
      height: edit.sourceVideo.height,
      width: edit.sourceVideo.width,
      references: references.map((assetId) => ({
        assetId,
        role: 'character',
      })),
      videoReferenceIds: videoReferences,
      resolution: this.string(args.resolution),
    });
    if (!compiled.dispatch)
      return this.unavailable('Source-video edit compilation is unavailable.');
    return this.estimate.estimateWithSnapshot({
      organizationId: context.organizationId,
      category: 'video',
      modelKey: model,
      dimensions: {
        width: edit.sourceVideo.width,
        height: edit.sourceVideo.height,
      },
      duration: edit.sourceVideo.durationSeconds,
      outputs: 1,
      resolution:
        typeof compiled.dispatch.resolution === 'string'
          ? compiled.dispatch.resolution
          : undefined,
      preparedVideo: {
        providerInput: compiled.dispatch,
        inputDuration: edit.inputDuration,
      },
    });
  }

  /** The words a clip speaks, where `generate` takes them. */
  private speech(args: Record<string, unknown>): string | undefined {
    const structured = args.structuredPrompt;
    return typeof structured === 'object' &&
      structured !== null &&
      'speech' in structured
      ? this.string(structured.speech)
      : undefined;
  }

  private string(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private unavailable(unavailableDetail?: string): AgentGenerationQuote {
    return {
      credits: null,
      isAvailable: false,
      modelKey: null,
      ...(unavailableDetail ? { unavailableDetail } : {}),
      unavailableReason:
        AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT,
    };
  }
}
