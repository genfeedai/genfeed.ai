import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { VoiceGenerationService } from '@api/collections/voices/services/voice-generation.service';
import { resolveVideoQuoteResolution } from '@api/helpers/utils/credits/video-quote-selectors.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import {
  isFlux3ImageModel,
  resolveStudioGenerationDimensions,
} from '@genfeedai/contracts/constants';
import {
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
  ) {}

  async execute(
    params: Record<string, unknown>,
    ctx: ToolExecutionContext,
  ): Promise<AgentToolResult> {
    const balance = await this.readBalance(ctx.organizationId);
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
      !outputs.ok
    ) {
      return this.result(balance, {
        credits: null,
        status: 'unavailable',
        unavailableReason:
          AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT,
      });
    }

    // Auto: the router picks the model this request would run on, then the
    // pick is priced like a named one, so estimate and charge cannot drift.
    let pickedModelKey: string | undefined;
    const isAutoPick = isAutoModelKey(modelKey.value);
    if (isAutoPick && type !== 'music') {
      const pick = await this.routeAuto(type, params, ctx);
      if (!pick.modelKey) return this.result(balance, pick.estimate);
      pickedModelKey = pick.modelKey;
    }

    const concreteModelKey = pickedModelKey ?? modelKey.value;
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
        resolution.value === undefined &&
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
    const request =
      type === 'image' &&
      resolution.value !== undefined &&
      studioRequest.resolution === undefined &&
      studioRequest.quality === undefined
        ? { ...studioRequest, resolution: resolution.value }
        : studioRequest;

    try {
      const quote = await this.estimateService.estimate({
        ...request,
        organizationId: ctx.organizationId,
      });
      return this.result(
        balance,
        quote.isAvailable && quote.credits !== null
          ? {
              credits: quote.credits,
              ...(isAutoPick && quote.modelKey
                ? { isAutoPick: true, modelKey: quote.modelKey }
                : {}),
              status: 'estimated',
            }
          : {
              credits: null,
              ...(isAutoPick && quote.modelKey
                ? { modelKey: quote.modelKey }
                : {}),
              status: 'unavailable',
              ...(quote.unavailableDetail
                ? { unavailableDetail: quote.unavailableDetail }
                : {}),
              unavailableReason: quote.unavailableReason,
            },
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
   * The model Auto resolves to for this request, exactly as the Studio review
   * card and the MCP approval route it. A pick the router cannot price comes
   * back as the unavailable estimate to return.
   */
  private async routeAuto(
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
    // The router ranks models on the prompt, so a pick made without one
    // could differ from the model generation then uses.
    const prompt = promptInput.value;
    if (type !== 'image-edit' && !prompt) {
      return {
        estimate: {
          credits: null,
          status: 'unavailable',
          unavailableDetail:
            'Pass prompt so the router can pick the model to price, or pass modelKey.',
          unavailableReason:
            AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT,
        },
      };
    }
    const aspectRatio = readOptionalString(params.aspectRatio);
    const duration = readOptionalNumber(params.duration);
    const outputs = readOptionalNumber(params.outputs);
    try {
      const pick = await this.estimateService.estimate({
        ...(aspectRatio.ok && aspectRatio.value && type !== 'image-edit'
          ? { aspectRatio: aspectRatio.value }
          : {}),
        category: type,
        ...(type === 'video' && duration.ok && duration.value !== undefined
          ? { duration: duration.value }
          : {}),
        ...(outputs.ok && outputs.value !== undefined && type !== 'video'
          ? { outputs: outputs.value }
          : {}),
        organizationId: ctx.organizationId,
        ...(prompt ? { prompt } : {}),
      });
      if (pick.modelKey && pick.isAvailable)
        return {
          estimate: { credits: null, status: 'auto' },
          modelKey: pick.modelKey,
        };
      return {
        estimate: {
          credits: null,
          ...(pick.modelKey ? { modelKey: pick.modelKey } : {}),
          status: 'unavailable',
          ...(pick.unavailableDetail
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

  private invalidOutputs(): StudioGenerationCostEstimate {
    return {
      credits: null,
      status: 'unavailable',
      unavailableDetail: 'outputs must be a whole number from 1 to 8.',
      unavailableReason: AgentGenerationQuoteUnavailableReason.MISSING_SETTING,
    };
  }

  /**
   * Speech is priced per character by the model the router picks for the
   * voice. A workspace that speaks with its own provider key pays nothing.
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
        ctx.organizationId,
        { text: text.value, voiceId: voiceId.value },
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

  private async readBalance(organizationId: string): Promise<number | null> {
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
