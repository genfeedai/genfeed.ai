import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import {
  type GenerationBillingRequest,
  GenerationBillingService,
} from '@api/collections/credits/services/generation-billing.service';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import {
  estimateAvatarSpeechSeconds,
  readAvatarDurationSeconds,
} from '@api/collections/videos/services/avatar-video-duration.util';
import type {
  AvatarGenerationFunding,
  AvatarModelSelection,
  AvatarRenderQuote,
  AvatarVideoGenerationContext,
  AvatarVideoGenerationParams,
  ResolvedIdentity,
} from '@api/collections/videos/services/avatar-video-generation.types';
import { AvatarVideoModelService } from '@api/collections/videos/services/avatar-video-model.service';
import type { GenerationPlaceholderScope } from '@api/common/interfaces/generation-placeholder-lifecycle.interface';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { ByokService } from '@api/services/byok/byok.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActivitySource,
  ByokProvider,
  PricingType,
} from '@genfeedai/contracts';
import {
  HEYGEN_AVATAR_6_DEFAULT_RESOLUTION,
  isHeyGenAvatar6Engine,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

/** Owns admission, output funding and attachment recovery for an avatar render. */
@Traced()
@Injectable()
export class AvatarVideoBillingService {
  constructor(
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly generationBilling: GenerationBillingService,
    private readonly modelCreditQuote: ModelCreditQuoteService,
    private readonly loggerService: LoggerService,
    private readonly avatarModels: AvatarVideoModelService,
    private readonly byokService: ByokService,
    private readonly heygenService: HeyGenService,
    private readonly prisma: PrismaService,
    private readonly filesClient: FilesClientService,
  ) {}

  /**
   * Pin provider keys before reserving, so a BYOK change cannot change who
   * pays, and choose the engine row the render is priced as. A render on the
   * organization's own HeyGen key is free to the platform. ElevenLabs speech
   * always runs on the organization's own ElevenLabs key.
   */
  async resolveFunding(
    params: AvatarVideoGenerationParams,
    identity: ResolvedIdentity,
    organizationId: string,
    threadId?: string,
  ): Promise<AvatarGenerationFunding> {
    const selection = await this.avatarModels.resolve(
      params,
      identity.avatarRef,
      organizationId,
      threadId,
    );
    const connection =
      identity.heygenConnection ??
      (await this.heygenService.resolveOrganizationConnection(organizationId));
    identity.heygenConnection = connection;
    const elevenLabsKey = identity.elevenlabsVoiceId
      ? await this.byokService.lookupApiKey(
          organizationId,
          ByokProvider.ELEVENLABS,
        )
      : null;
    // ElevenLabs speech runs only on the organization's own account.
    if (identity.elevenlabsVoiceId && !elevenLabsKey)
      throw new BadRequestException(
        'Connect your ElevenLabs account in Settings → Integrations to use an ElevenLabs voice.',
      );
    const keys = {
      ...(selection.engine ? { engine: selection.engine } : {}),
      ...(selection.resolution ? { resolution: selection.resolution } : {}),
      heygenApiKey: connection.apiKey,
      elevenLabsApiKey: elevenLabsKey?.apiKey,
      modelKey: selection.modelKey,
    };
    if (connection.binding.kind === 'byok') {
      // A saved Genfeed voice is spoken by Genfeed's own managed voices
      // runtime, which has no per-character rate: owner decision (#6932) is
      // that it is included with a render on the organization's own HeyGen
      // key.
      return { ...keys, billingMode: 'byok', credits: 0 };
    }
    const quote = await this.quoteRender(
      selection,
      await this.estimateRenderSeconds(params, identity, organizationId),
    );
    return {
      ...keys,
      billingMode: 'platform',
      credits: quote.credits,
      ...(quote.durationQuote ? { durationQuote: quote.durationQuote } : {}),
    };
  }

  /**
   * The clip length a render is held for. Audio that drives the clip is the
   * meter: its measured length, never the script. A script alone is
   * estimated. Settlement corrects either to the duration HeyGen returns.
   */
  private async estimateRenderSeconds(
    params: AvatarVideoGenerationParams,
    identity: ResolvedIdentity,
    organizationId: string,
  ): Promise<number | undefined> {
    const audioIngredientId =
      identity.audioIngredientId ?? params.audioIngredientId;
    const audioUrl = identity.audioUrl ?? params.audioUrl;
    if (!audioIngredientId && !audioUrl)
      return params.text.trim()
        ? estimateAvatarSpeechSeconds(params.text)
        : undefined;
    const measured = await this.measureAudioSeconds({
      audioIngredientId,
      audioUrl,
      organizationId,
    });
    if (measured === undefined)
      throw new BadRequestException(
        'The narration length could not be measured, so this avatar cannot be priced. Choose a saved narration with a known length.',
      );
    return Math.ceil(measured);
  }

  /**
   * The measured length of the audio that drives a render: the narration
   * ingredient's recorded duration, else a probe of the audio itself.
   */
  private async measureAudioSeconds(input: {
    audioIngredientId?: string;
    audioUrl?: string;
    organizationId: string;
  }): Promise<number | undefined> {
    if (!input.audioIngredientId)
      throw new BadRequestException(
        'Select a saved narration asset so the priced audio is the audio rendered.',
      );
    return this.measureIngredientSeconds({
      ingredientId: input.audioIngredientId,
      mediaType: 'audio',
      mediaUrl: input.audioUrl,
      organizationId: input.organizationId,
    });
  }

  /** Saved media's length: the stored one, else a probe of `mediaUrl`. */
  async measureIngredientSeconds(input: {
    ingredientId: string;
    mediaType: 'audio' | 'video';
    mediaUrl?: string;
    organizationId: string;
  }): Promise<number | undefined> {
    const ingredient = await this.prisma.ingredient.findFirst({
      select: { metadata: { select: { duration: true } } },
      where: {
        id: input.ingredientId,
        isDeleted: false,
        organizationId: input.organizationId,
      },
    });
    if (!ingredient) return undefined;
    const measured = readAvatarDurationSeconds(ingredient.metadata?.duration);
    if (measured !== undefined) return measured;
    if (!input.mediaUrl) return undefined;
    return this.probeSeconds(input.mediaUrl, input.mediaType);
  }

  private async probeSeconds(
    url: string,
    mediaType: 'audio' | 'video',
  ): Promise<number | undefined> {
    try {
      const probe = await this.filesClient.probeMediaFromUrl(url, mediaType);
      return readAvatarDurationSeconds(probe.durationSeconds);
    } catch (error: unknown) {
      this.loggerService.warn('Source media length could not be probed', {
        errorType: error instanceof Error ? error.name : 'Unknown',
        mediaType,
      });
      return undefined;
    }
  }

  /**
   * Binds a render to its hold before its provider id is persisted, carrying
   * the frozen per-second quote that settlement re-prices.
   */
  bindRender(
    request: GenerationBillingRequest,
    funding: AvatarGenerationFunding,
    ingredientId: string,
  ): Promise<void> {
    return this.generationBilling.bindOutput(request, {
      credits: request.creditsConfig?.amount ?? funding.credits,
      ingredientId,
      ...(funding.durationQuote
        ? { metadata: { avatarDurationQuote: funding.durationQuote } }
        : {}),
      submissionIntentProvider: ByokProvider.HEYGEN,
    });
  }

  /**
   * The photo-animation price of a script, for callers that quote before a
   * render resolves its identity (remix runs and scenes): the per-second
   * `heygen/avatar` row at the script's estimated length.
   */
  async quotePlatformCredits(script: string): Promise<number> {
    if (!script.trim())
      throw new BadRequestException('Add a script to price this avatar.');
    return (
      await this.quoteRender(
        { modelKey: MODEL_KEYS.HEYGEN_AVATAR },
        estimateAvatarSpeechSeconds(script),
      )
    ).credits;
  }

  /** Read the funding source without reserving credits or exposing credentials. */
  async quoteCatalogRender(
    selection: AvatarModelSelection,
    seconds: number,
    organizationId: string,
  ) {
    const { binding } =
      await this.heygenService.resolveOrganizationConnection(organizationId);
    if (binding.organizationId !== organizationId)
      throw new BadRequestException('HeyGen account unavailable.');
    const { credits, durationQuote } = await this.quoteRender(
      selection,
      seconds,
    );
    const providerEstimateUsd = durationQuote?.snapshot.providerCostUsd;
    if (
      typeof providerEstimateUsd !== 'number' ||
      !Number.isFinite(providerEstimateUsd) ||
      providerEstimateUsd <= 0 ||
      !Number.isFinite(credits)
    )
      throw new ServiceUnavailableException('Avatar pricing unavailable.');
    return {
      billingMode: binding.kind,
      credits: binding.kind === 'byok' ? 0 : credits,
      providerEstimateUsd,
    };
  }

  /**
   * Admission price for a render at its estimated clip length. Photo animation
   * is priced on the per-second `heygen/avatar` row; an engine row from the
   * reviewed `avatar_type` rate (Avatar 6: the rate for the chosen resolution), and an avatar type the
   * sheet does not price is refused, never guessed. The frozen quote rides on the hold so settlement
   * re-prices it at the duration HeyGen returns.
   */
  async quoteRender(
    selection: AvatarModelSelection,
    estimatedSeconds: number | undefined,
  ): Promise<AvatarRenderQuote> {
    const { avatarType, engine } = selection;
    // Avatar 6 is billed by output resolution (1080p or 2K), the other engines
    // by look type.
    const selectors: Record<string, string> | undefined = isHeyGenAvatar6Engine(
      engine,
    )
      ? {
          resolution:
            selection.resolution ?? HEYGEN_AVATAR_6_DEFAULT_RESOLUTION,
        }
      : avatarType
        ? { avatar_type: avatarType }
        : undefined;
    if (engine && !selectors)
      throw new BadRequestException(
        'The avatar type could not be verified, so the render cannot be priced.',
      );
    if (estimatedSeconds === undefined)
      throw new BadRequestException(
        'Add a script or a saved narration with a known length to price this avatar.',
      );
    if (!engine || !selectors)
      return this.quotePerSecond(MODEL_KEYS.HEYGEN_AVATAR, estimatedSeconds);
    const snapshot = await this.modelCreditQuote.quoteSnapshotByKey(
      selection.modelKey,
      { duration: estimatedSeconds, selectors },
    );
    // A flat reading of the per-second row would bill one second as a clip.
    if (snapshot.costSource !== 'reviewed-provider' || !(snapshot.credits > 0))
      throw new ServiceUnavailableException({
        code: 'PRICING_UNAVAILABLE',
        detail: 'The avatar engine has no reviewed per-second rate.',
        message: `Pricing is unavailable for ${selection.modelKey}: the avatar engine has no reviewed per-second rate.`,
        modelKey: selection.modelKey,
        title: 'Pricing is unavailable for this generation',
      });
    return {
      credits: snapshot.credits,
      durationQuote: { estimatedSeconds, snapshot },
    };
  }

  /**
   * HeyGen bills photo animation and video translation at one per-second rate
   * each, with no selector, so
   * the configured provider cost and the reviewed rate agree and either may
   * price it. It must still be metered per second: a flat reading would bill
   * one second as the whole clip, and zero would be a free render.
   */
  private async quotePerSecond(
    modelKey: string,
    estimatedSeconds: number,
  ): Promise<AvatarRenderQuote> {
    const snapshot = await this.modelCreditQuote.quoteSnapshotByKey(modelKey, {
      duration: estimatedSeconds,
    });
    if (
      snapshot.pricingProfile.pricingType !== PricingType.PER_SECOND ||
      !Number.isFinite(snapshot.credits) ||
      !(snapshot.credits > 0)
    )
      throw new BusinessLogicException(
        'Avatar video pricing is not configured',
        { modelKey },
        'PRICING_NOT_CONFIGURED',
      );
    return {
      credits: snapshot.credits,
      durationQuote: { estimatedSeconds, snapshot },
    };
  }

  async openBilling(
    funding: AvatarGenerationFunding,
    context: AvatarVideoGenerationContext,
    placeholderScope?: GenerationPlaceholderScope,
  ): Promise<GenerationBillingRequest | undefined> {
    if (
      funding.billingMode !== 'platform' ||
      placeholderScope?.settleCreditsExternally ||
      context.settleCreditsExternally
    ) {
      return undefined;
    }
    if (context.request && this.generationBilling.hasPool(context.request)) {
      return context.request;
    }
    return this.generationBilling.holdForService({
      brandId: context.brandId,
      credits: funding.credits,
      description: `Avatar video generation - ${funding.modelKey}`,
      organizationId: context.organizationId,
      source: ActivitySource.VIDEO_GENERATION,
      userId: context.userId,
    });
  }

  recordSubmissionRejection(
    ingredientId: string,
    organizationId: string,
  ): Promise<void> {
    return this.generationBilling.recordSubmissionRejection(
      ingredientId,
      organizationId,
    );
  }

  async releaseGenerationHold(
    ingredientId: string,
    organizationId: string,
  ): Promise<void> {
    try {
      await this.generationBilling.releaseOutput(ingredientId, organizationId);
    } catch (error: unknown) {
      this.loggerService.error(
        `AvatarVideoBillingService generation hold release failed`,
        error,
        { ingredientId, organizationId },
      );
    }
  }

  async assertPlaceholderCredits(
    context: AvatarVideoGenerationContext,
    credits: number,
    placeholderScope?: GenerationPlaceholderScope,
  ): Promise<void> {
    if (
      !placeholderScope?.settleCreditsExternally ||
      placeholderScope.isByokBypass
    )
      return;
    const hasCredits =
      await this.creditsUtilsService.checkOrganizationCreditsAvailable(
        context.organizationId,
        credits,
      );
    if (hasCredits) return;
    throw new HttpException(
      {
        detail: 'Insufficient credits for avatar generation.',
        title: 'Insufficient credits',
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }

  /**
   * Platform hold for `POST /videos/lip-sync`. The voice ingredient's measured
   * duration is the meter, else a probe of `audioUrl` (its own media URL);
   * an unmeasurable voice refuses the render instead of charging a flat
   * credit. A customer HeyGen key skips the platform hold.
   */
  async fundLipSync(input: {
    audioIngredientId: string;
    audioUrl?: string;
    brandId?: string | null;
    organizationId: string;
    useCustomerKey: boolean;
    userId: string;
  }): Promise<{
    funding: AvatarGenerationFunding;
    request?: GenerationBillingRequest;
  }> {
    if (input.useCustomerKey) {
      return {
        funding: {
          billingMode: 'byok',
          credits: 0,
          modelKey: MODEL_KEYS.HEYGEN_AVATAR,
        },
      };
    }
    const measured = await this.measureAudioSeconds(input);
    if (measured === undefined) {
      throw new BadRequestException(
        'Add a saved narration with a known length to price this avatar.',
      );
    }
    return this.holdPerSecondRender({
      ...input,
      description: 'Lip-sync photo avatar video generation',
      modelKey: MODEL_KEYS.HEYGEN_AVATAR,
      seconds: measured,
    });
  }

  /** The price of translating a video of this length, without holding it. */
  async quoteVideoTranslation(
    organizationId: string,
    seconds: number,
  ): Promise<{ billingMode: 'byok' | 'platform'; credits: number }> {
    const { binding } =
      await this.heygenService.resolveOrganizationConnection(organizationId);
    if (binding.kind === 'byok') return { billingMode: 'byok', credits: 0 };
    const { credits } = await this.quotePerSecond(
      MODEL_KEYS.HEYGEN_VIDEO_TRANSLATION,
      Math.ceil(seconds),
    );
    return { billingMode: 'platform', credits };
  }

  /**
   * Funds one dubbed video. The source video's measured length is the meter,
   * and a source that cannot be measured is refused. On the organization's own
   * HeyGen key nothing is charged: the request only records who paid, which the
   * recovery sweep needs to finish the job if polling never started.
   */
  async fundVideoTranslation(input: {
    brandId?: string | null;
    maximumCredits?: number;
    organizationId: string;
    useCustomerKey: boolean;
    userId: string;
    videoId: string;
    videoUrl: string;
  }): Promise<{
    funding: AvatarGenerationFunding;
    request: GenerationBillingRequest;
  }> {
    const description = 'Video translation';
    const modelKey = MODEL_KEYS.HEYGEN_VIDEO_TRANSLATION;
    if (input.useCustomerKey)
      return {
        funding: { billingMode: 'byok', credits: 0, modelKey },
        request: {
          creditsConfig: {
            amount: 0,
            description,
            isByokBypass: true,
            settlement: 'completion',
            source: ActivitySource.VIDEO_GENERATION,
          },
          user: {
            brandId: input.brandId ?? '',
            id: input.userId,
            organizationId: input.organizationId,
            userId: input.userId,
          },
        },
      };
    const measured = await this.measureIngredientSeconds({
      ingredientId: input.videoId,
      mediaType: 'video',
      mediaUrl: input.videoUrl,
      organizationId: input.organizationId,
    });
    if (measured === undefined)
      throw new BadRequestException(
        'The video length could not be measured, so this translation cannot be priced.',
      );
    return this.holdPerSecondRender({
      ...input,
      description,
      modelKey,
      seconds: measured,
    });
  }

  private async holdPerSecondRender(input: {
    brandId?: string | null;
    description: string;
    maximumCredits?: number;
    modelKey: string;
    organizationId: string;
    seconds: number;
    userId: string;
  }): Promise<{
    funding: AvatarGenerationFunding;
    request: GenerationBillingRequest;
  }> {
    const quote = await this.quotePerSecond(
      input.modelKey,
      Math.ceil(input.seconds),
    );
    if (
      input.maximumCredits !== undefined &&
      quote.credits > input.maximumCredits
    )
      throw new ConflictException(
        'The price went up after it was accepted. Review the new price.',
      );
    const request = await this.generationBilling.holdForService({
      brandId: input.brandId,
      credits: quote.credits,
      description: input.description,
      organizationId: input.organizationId,
      source: ActivitySource.VIDEO_GENERATION,
      userId: input.userId,
    });
    return {
      funding: {
        billingMode: 'platform',
        credits: quote.credits,
        ...(quote.durationQuote ? { durationQuote: quote.durationQuote } : {}),
        modelKey: input.modelKey,
      },
      request,
    };
  }

  releasePool(request: GenerationBillingRequest): Promise<void> {
    return this.generationBilling.releasePool(request);
  }

  async rememberAcceptedOutput(
    input: Parameters<GenerationBillingService['rememberAcceptedOutput']>[0],
  ): Promise<void> {
    try {
      await this.generationBilling.rememberAcceptedOutput(input);
    } catch (error: unknown) {
      this.loggerService.error(
        'Accepted avatar attachment recovery failed; retain its funding',
        error,
        input,
      );
    }
  }
}
