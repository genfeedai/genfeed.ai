import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import {
  hasOnlyNativeSound,
  NATIVE_SOUND_MESSAGE,
} from '@api/collections/models/utils/native-sound.util';
import { VoiceGenerationService } from '@api/collections/voices/services/voice-generation.service';
import { resolveVideoQuoteResolution } from '@api/helpers/utils/credits/video-quote-selectors.util';
import { interactiveUserId } from '@api/services/agent-orchestrator/tools/agent-media-model.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { resolveAgentVideoPriority } from '@api/services/agent-orchestrator/tools/agent-video-priority.util';
import { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import { MediaTaskModelService } from '@api/services/router/media-task-model.service';
import { VideoLengthGateService } from '@api/services/router/video-length-gate.service';
import { RouterPriority, VoiceProvider } from '@genfeedai/contracts';
import {
  isFlux3ImageModel,
  resolveStudioGenerationDimensions,
  voiceSpeechModelKeysFor,
} from '@genfeedai/contracts/constants';
import {
  type AgentGenerationQuote,
  AgentGenerationQuoteUnavailableReason,
  type AgentToolResult,
} from '@genfeedai/contracts/interfaces';
import type { StudioGenerationCostEstimate } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import {
  buildStudioGenerationQuoteRequest,
  isAutoStudioModelKey,
} from '@genfeedai/pricing';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

function readOptionalString(
  value: unknown,
): { ok: true; value?: string } | { ok: false } {
  if (value === undefined) return { ok: true };
  if (typeof value !== 'string') return { ok: false };
  const trimmed = value.trim();
  return { ok: true, value: trimmed.length > 0 ? trimmed : undefined };
}

function readOptionalNumber(
  value: unknown,
): { ok: true; value?: number } | { ok: false } {
  if (value === undefined) return { ok: true };
  if (typeof value !== 'number') return { ok: false };
  return { ok: true, value };
}

/** The tool text tells callers to pass "Auto"; the Studio key is lower case. */
function isAutoModelKey(modelKey: string | undefined): boolean {
  return isAutoStudioModelKey(modelKey?.toLowerCase());
}

function readFiniteBalance(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}

/**
 * Read-only Studio estimate plus the credits-bar balance.
 * Prices nothing itself: the estimate is the server quote admission charges
 * (`AgentGenerationEstimateService`) and the balance is the wallet.
 */
@Traced()
@Injectable()
export class AgentGenerationCostToolHandler {
  constructor(
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly estimateService: AgentGenerationEstimateService,
    private readonly voiceGeneration: VoiceGenerationService,
    private readonly mediaTaskModel: MediaTaskModelService,
    private readonly videoLength: VideoLengthGateService,
  ) {}

  async execute(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const balance = await this.readBalance(ctx);
    if (params.type === 'voice')
      return this.estimateVoice(params, ctx, balance);
    const type =
      params.type === 'image' ||
      params.type === 'image-edit' ||
      params.type === 'music' ||
      params.type === 'video'
        ? params.type
        : null;
    const modelKey = readOptionalString(params.modelKey);
    const aspectRatio = readOptionalString(params.aspectRatio);
    const resolution = readOptionalString(params.resolution);
    const duration = readOptionalNumber(params.duration);
    const outputs = readOptionalNumber(params.outputs);
    if (
      !type ||
      !modelKey.ok ||
      !aspectRatio.ok ||
      !resolution.ok ||
      !duration.ok ||
      !outputs.ok ||
      !readOptionalString(params.speech).ok
    ) {
      return this.result(balance, {
        credits: null,
        status: 'unavailable',
        unavailableReason:
          AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT,
      });
    }

    const tooLong =
      type === 'video' &&
      (await this.tooLongEstimate({ ...params, model: modelKey.value }, ctx));
    if (tooLong) return this.result(balance, tooLong);

    // No model named: the saved default, or the router's pick for Auto, is the
    // model this request would run on. It is then priced like a named one, so
    // estimate and charge cannot drift.
    let pickedModelKey: string | undefined;
    const isAutoPick = isAutoModelKey(modelKey.value);
    if (isAutoPick && type !== 'music') {
      const pick = await this.pickModel(type, params, ctx);
      if (!pick.modelKey) return this.result(balance, pick.estimate);
      pickedModelKey = pick.modelKey;
    }

    const concreteModelKey = pickedModelKey ?? modelKey.value;
    if (
      type === 'video' &&
      params.isAudioEnabled === false &&
      concreteModelKey &&
      hasOnlyNativeSound(concreteModelKey)
    )
      return this.result(balance, {
        credits: null,
        status: 'unavailable',
        unavailableDetail: NATIVE_SOUND_MESSAGE,
        unavailableReason:
          AgentGenerationQuoteUnavailableReason.MISSING_SETTING,
      });
    // The composer defaults for omitted inputs; dimensions come from the same
    // function Studio submits with, so megapixel tariffs quote identically.
    const resolvedAspectRatio =
      aspectRatio.value ?? (type === 'video' ? '16:9' : '1:1');
    const resolvedResolution =
      type === 'video'
        ? resolveVideoQuoteResolution(concreteModelKey, resolution.value)
        : (resolution.value ?? '1K');
    const dimensions = resolveStudioGenerationDimensions(
      resolvedAspectRatio,
      resolvedResolution,
    );
    const studioRequest = buildStudioGenerationQuoteRequest({
      aspectRatio: resolvedAspectRatio,
      duration: type === 'video' ? (duration.value ?? 5) : duration.value,
      height: dimensions.height,
      // Studio submits the toggle as false unless it is switched on.
      isAudioEnabled:
        type === 'video' ? params.isAudioEnabled === true : undefined,
      modelKey: type === 'music' && isAutoPick ? undefined : concreteModelKey,
      outputs: outputs.value ?? 1,
      // FLUX.3 names its tiers in lower case, so the Studio default "1K" is
      // not one of them.
      resolution:
        type === 'video'
          ? resolution.value
          : resolution.value === undefined &&
              concreteModelKey &&
              isFlux3ImageModel(concreteModelKey)
            ? '1k'
            : resolvedResolution,
      type,
      width: dimensions.width,
    });
    if (!studioRequest) {
      return this.result(balance, {
        credits: null,
        status: 'unavailable',
        unavailableReason:
          AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT,
      });
    }
    // `generate` forwards a caller's resolution to every image model, so the
    // estimate does too; Studio only carries it for FLUX.3 and quality models,
    // which would otherwise quote the model's default tier for a 2K request.
    // A video model with a resolution table gets the caller's value too: Studio
    // swaps one the model lacks for its default, which would price a render
    // dispatch refuses.
    const isCallerResolutionQuoted =
      (type === 'image' &&
        studioRequest.resolution === undefined &&
        studioRequest.quality === undefined) ||
      (type === 'video' && studioRequest.resolution !== undefined);
    const request =
      isCallerResolutionQuoted && resolution.value !== undefined
        ? { ...studioRequest, resolution: resolution.value }
        : studioRequest;

    try {
      const quote = await this.estimateService.estimate({
        ...request,
        ...(isAutoPick && modelKey.value ? { autoSelectModel: true } : {}),
        brandId: ctx.brandId,
        organizationId: ctx.organizationId,
        threadId: ctx.threadId,
        userId: interactiveUserId(ctx),
      });
      return this.result(
        balance,
        this.displayEstimate(quote, Boolean(isAutoPick)),
      );
    } catch (error: unknown) {
      // Invalid output counts reject; the tool still answers with the balance.
      if (error instanceof BadRequestException) {
        return this.result(balance, this.invalidOutputs());
      }
      throw error;
    }
  }

  /**
   * The model this request runs on when it names none: the saved default, or
   * the router's pick when none is saved or the caller asked for Auto. The
   * Studio review card and the MCP approval resolve it the same way. A pick
   * that cannot be priced comes back as the unavailable estimate to return.
   */
  private async pickModel(
    type: 'image' | 'image-edit' | 'video',
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<{ estimate: StudioGenerationCostEstimate; modelKey?: string }> {
    const promptInput = readOptionalString(params.prompt);
    if (!promptInput.ok) {
      return {
        estimate: {
          credits: null,
          status: 'unavailable',
          unavailableReason:
            AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT,
        },
      };
    }
    const prompt = promptInput.value;
    const aspectRatio = readOptionalString(params.aspectRatio);
    const duration = readOptionalNumber(params.duration);
    const resolution = readOptionalString(params.resolution);
    const outputs = readOptionalNumber(params.outputs);
    const speech = readOptionalString(params.speech);
    try {
      const pick = await this.estimateService.estimate({
        // `modelKey` is absent or Auto here.
        ...(params.modelKey ? { autoSelectModel: true } : {}),
        brandId: ctx.brandId,
        ...(aspectRatio.ok && aspectRatio.value && type !== 'image-edit'
          ? { aspectRatio: aspectRatio.value }
          : {}),
        category: type,
        ...(type === 'video' && duration.ok && duration.value !== undefined
          ? { duration: duration.value }
          : {}),
        ...(type === 'video' && resolution.ok && resolution.value
          ? { resolution: resolution.value }
          : {}),
        ...(outputs.ok && outputs.value !== undefined && type !== 'video'
          ? { outputs: outputs.value }
          : {}),
        ...(type === 'video' && speech.ok && speech.value
          ? { speech: speech.value }
          : {}),
        ...(type === 'image-edit'
          ? {}
          : { hasImageInput: params.hasImageInput === true }),
        organizationId: ctx.organizationId,
        // The priority `generate` routes with, so both land on one model.
        prioritize:
          type === 'video'
            ? resolveAgentVideoPriority(ctx)
            : ctx.generationPriority || RouterPriority.QUALITY,
        ...(prompt ? { prompt } : {}),
        threadId: ctx.threadId,
        userId: interactiveUserId(ctx),
      });
      if (pick.modelKey && pick.isAvailable)
        return {
          estimate: { credits: null, status: 'auto' },
          modelKey: pick.modelKey,
        };
      // The router ranks models on the prompt, so a pick made without one
      // could differ from the model generation then uses.
      const isPromptMissing =
        !prompt &&
        pick.unavailableReason ===
          AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT;
      return {
        estimate: {
          credits: null,
          ...(pick.modelKey ? { modelKey: pick.modelKey } : {}),
          status: 'unavailable',
          ...(isPromptMissing
            ? {
                unavailableDetail:
                  'Pass prompt so the router can pick the model to price, or pass modelKey.',
              }
            : pick.unavailableDetail
              ? { unavailableDetail: pick.unavailableDetail }
              : {}),
          unavailableReason: pick.unavailableReason,
        },
      };
    } catch (error: unknown) {
      if (error instanceof BadRequestException)
        return { estimate: this.invalidOutputs() };
      throw error;
    }
  }

  /** The answer for a clip longer than any model makes, or null when one can. */
  private async tooLongEstimate(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<StudioGenerationCostEstimate | null> {
    const refusal = await this.videoLength.refusal(params, ctx);
    return refusal
      ? {
          credits: null,
          status: 'unavailable',
          unavailableDetail: refusal.error,
          unavailableReason:
            AgentGenerationQuoteUnavailableReason.MISSING_SETTING,
        }
      : null;
  }

  private invalidOutputs(): StudioGenerationCostEstimate {
    return {
      credits: null,
      status: 'unavailable',
      unavailableDetail: 'outputs must be a whole number from 1 to 8.',
      unavailableReason: AgentGenerationQuoteUnavailableReason.MISSING_SETTING,
    };
  }

  /**
   * Speech is priced per character by the saved voice model, or the one the
   * router picks for the voice. A workspace that speaks with its own provider key pays nothing.
   */
  private async estimateVoice(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
    balance: number | null,
  ): Promise<AgentToolResult> {
    const text = readOptionalString(params.text);
    const voiceId = readOptionalString(params.voiceId);
    if (!text.ok || !voiceId.ok || !text.value || !voiceId.value) {
      return this.result(balance, {
        credits: null,
        status: 'unavailable',
        unavailableDetail:
          'Pass text and voiceId: speech is priced by the characters spoken.',
        unavailableReason:
          AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT,
      });
    }
    try {
      const quote = await this.voiceGeneration.estimateSpeech(
        { brandId: ctx.brandId, organizationId: ctx.organizationId },
        await this.mediaTaskModel.withPersonalDefault(
          'voice',
          {
            organizationId: ctx.organizationId,
            threadId: ctx.threadId,
            userId: interactiveUserId(ctx),
          },
          { text: text.value, voiceId: voiceId.value },
          voiceSpeechModelKeysFor(VoiceProvider.ELEVENLABS),
        ),
      );
      return this.result(balance, {
        billingMode: quote.billingMode,
        credits: quote.credits,
        isAutoPick: true,
        modelKey: quote.modelKey,
        status: 'estimated',
      });
    } catch (error: unknown) {
      if (error instanceof ServiceUnavailableException) {
        return this.result(balance, {
          credits: null,
          status: 'unavailable',
          unavailableReason:
            AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED,
        });
      }
      if (error instanceof ForbiddenException) {
        return this.result(balance, {
          credits: null,
          status: 'unavailable',
          unavailableReason:
            AgentGenerationQuoteUnavailableReason.MODEL_UNAVAILABLE,
        });
      }
      // The voice, text and provider checks name the setting in a fixed sentence.
      if (error instanceof BadRequestException) {
        return this.result(balance, {
          credits: null,
          status: 'unavailable',
          unavailableDetail: error.message,
          unavailableReason:
            AgentGenerationQuoteUnavailableReason.MISSING_SETTING,
        });
      }
      throw error;
    }
  }

  async readBalance({
    organizationId,
  }: Pick<ToolExecutionContext, 'organizationId'>): Promise<number | null> {
    try {
      return readFiniteBalance(
        await this.creditsUtilsService.getOrganizationCreditsBalance(
          organizationId,
        ),
      );
    } catch {
      return null;
    }
  }

  private displayEstimate(
    quote: AgentGenerationQuote,
    isAutoPick: boolean,
  ): StudioGenerationCostEstimate {
    const picked =
      isAutoPick && quote.modelKey ? { modelKey: quote.modelKey } : undefined;
    if (!quote.isAvailable || quote.credits === null)
      return {
        credits: null,
        ...picked,
        status: 'unavailable',
        ...(quote.unavailableDetail
          ? { unavailableDetail: quote.unavailableDetail }
          : {}),
        unavailableReason: quote.unavailableReason,
      };
    return {
      credits: quote.credits,
      ...(quote.maximumCredits !== undefined
        ? {
            estimatedCredits: quote.credits,
            maximumCredits: quote.maximumCredits,
          }
        : {}),
      ...(picked ? { ...picked, isAutoPick: true } : {}),
      status: 'estimated',
    };
  }

  private result(
    balance: number | null,
    estimate: StudioGenerationCostEstimate,
  ): AgentToolResult {
    return {
      creditsUsed: 0,
      data: { balance, estimate },
      success: true,
    };
  }
}
