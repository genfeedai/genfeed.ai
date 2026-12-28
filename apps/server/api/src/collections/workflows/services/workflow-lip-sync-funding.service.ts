import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import { readAvatarDurationSeconds } from '@api/collections/videos/services/avatar-video-duration.util';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import {
  isClipLengthBilled,
  type LipSyncEstimateBasis,
  type LipSyncLength,
} from '@api/collections/workflows/utils/workflow-lip-sync-estimate.util';
import { ByokService } from '@api/services/byok/byok.service';
import { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActivitySource,
  ByokProvider,
  PricingType,
} from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, HttpException, Injectable } from '@nestjs/common';

/** What a lip-sync node dispatches with and how its output is funded. */
export interface WorkflowLipSyncFunding {
  /** The provider key to dispatch with; absent means the platform Replicate key. */
  apiKey?: string;
  isByok: boolean;
  /** Binds the output to its hold before the provider sees the job. */
  bind(ingredientId: string): Promise<void>;
  /** A definitive rejection: the output hold goes back. */
  reject(ingredientId: string): Promise<void>;
  /** Returns whatever no output claimed. Always runs after dispatch. */
  releasePool(): Promise<void>;
}

interface LipSyncFundingInput {
  audioIngredientId: string;
  brandId: string;
  organizationId: string;
  userId: string;
}

interface VideoLipSyncFundingInput extends LipSyncFundingInput {
  model: string;
  syncMode: string;
  videoIngredientId: string;
  /** Read for its length when none was stored with the clip. */
  videoUrl: string;
}

/**
 * Funds a workflow lip-sync node before it dispatches. Photo animation holds
 * the per-second `heygen/avatar` row at the voice's measured length and the
 * HeyGen webhook (or poll) settles it to the clip HeyGen returns. Video mode
 * holds the lip-sync model's own tariff at the longest video the sync mode can
 * return, and the Replicate webhook settles it and refunds the rest. A customer
 * key holds nothing.
 */
@Traced()
@Injectable()
export class WorkflowLipSyncFundingService {
  constructor(
    private readonly avatarBilling: AvatarVideoBillingService,
    private readonly generationBilling: GenerationBillingService,
    private readonly modelQuotes: ModelCreditQuoteService,
    private readonly heygenService: HeyGenService,
    private readonly byokService: ByokService,
    private readonly prisma: PrismaService,
    private readonly loggerService: LoggerService,
    private readonly helper: WorkflowEngineExecutorHelperService,
  ) {}

  /**
   * What a lip-sync that has not run yet is expected to hold, priced like the
   * hold itself. Reserves nothing. Null when the length or the price is unknown.
   */
  async estimateCredits(
    basis: LipSyncEstimateBasis,
    organizationId: string,
  ): Promise<number | null> {
    if (await this.isCustomerKeyUsed(basis.isVideo, organizationId)) return 0;
    const lengths = await Promise.all(
      [basis, ...(basis.clip ? [basis.clip] : [])].map((length) =>
        this.expectedSeconds(length, organizationId),
      ),
    );
    const known = lengths.filter((seconds) => seconds !== undefined);
    if (known.length < lengths.length) return null;
    try {
      const { credits } = await this.modelQuotes.quoteSnapshotByKey(
        basis.model,
        { duration: Math.ceil(Math.max(...known)), organizationId },
      );
      return Number.isFinite(credits) && credits > 0 ? credits : null;
    } catch (error: unknown) {
      // An unpriced model is refused when the step starts, not in an estimate.
      if (error instanceof HttpException) return null;
      throw error;
    }
  }

  private async isCustomerKeyUsed(
    isVideo: boolean,
    organizationId: string,
  ): Promise<boolean> {
    if (isVideo)
      return Boolean(
        await this.byokService.lookupApiKey(
          organizationId,
          ByokProvider.REPLICATE,
        ),
      );
    const { binding } =
      await this.heygenService.resolveOrganizationConnection(organizationId);
    return binding.kind === 'byok';
  }

  private async expectedSeconds(
    { seconds, source }: LipSyncLength,
    organizationId: string,
  ): Promise<number | undefined> {
    if (seconds !== undefined) return seconds;
    const id =
      this.helper.extractIngredientId(source) ??
      (typeof source === 'string' && !source.includes('/')
        ? source
        : undefined);
    return id ? this.findSeconds(id, organizationId) : undefined;
  }

  async fundPhotoAnimation(
    input: LipSyncFundingInput,
  ): Promise<WorkflowLipSyncFunding> {
    // One connection decides both who pays and which key dispatches.
    const connection = await this.heygenService.resolveOrganizationConnection(
      input.organizationId,
    );
    const isByok = connection.binding.kind === 'byok';
    const funded = await this.avatarBilling.fundLipSync({
      audioIngredientId: input.audioIngredientId,
      brandId: input.brandId,
      organizationId: input.organizationId,
      useCustomerKey: isByok,
      userId: input.userId,
    });
    const request = funded.request;
    return {
      apiKey: connection.apiKey,
      isByok,
      bind: (ingredientId) =>
        request
          ? this.avatarBilling.bindRender(request, funded.funding, ingredientId)
          : Promise.resolve(),
      reject: (ingredientId) =>
        request
          ? this.avatarBilling.releaseGenerationHold(
              ingredientId,
              input.organizationId,
            )
          : Promise.resolve(),
      releasePool: () =>
        request ? this.avatarBilling.releasePool(request) : Promise.resolve(),
    };
  }

  async fundVideoLipSync(
    input: VideoLipSyncFundingInput,
  ): Promise<WorkflowLipSyncFunding> {
    const credential = await this.byokService.lookupApiKey(
      input.organizationId,
      ByokProvider.REPLICATE,
    );
    if (credential) {
      return {
        apiKey: credential.apiKey,
        isByok: true,
        bind: () => Promise.resolve(),
        reject: () => Promise.resolve(),
        releasePool: () => Promise.resolve(),
      };
    }
    const seconds = await this.longestOutputSeconds(input);
    // Unpriced models are refused here (PRICING_UNAVAILABLE), never guessed.
    const snapshot = await this.modelQuotes.quoteSnapshotByKey(input.model, {
      duration: seconds,
      organizationId: input.organizationId,
    });
    if (!Number.isFinite(snapshot.credits) || !(snapshot.credits > 0))
      throw new BadRequestException(
        `Pricing is unavailable for ${input.model}.`,
      );
    const request = await this.generationBilling.holdForService({
      brandId: input.brandId,
      credits: snapshot.credits,
      description: `Workflow lip-sync video generation - ${input.model}`,
      organizationId: input.organizationId,
      source: ActivitySource.VIDEO_GENERATION,
      userId: input.userId,
    });
    const isPerSecond =
      snapshot.pricingProfile.pricingType === PricingType.PER_SECOND;
    return {
      isByok: false,
      bind: (ingredientId) =>
        this.generationBilling.bindOutput(request, {
          credits: snapshot.credits,
          ingredientId,
          // Settlement re-prices a per-second hold at the stored output length.
          ...(isPerSecond
            ? {
                metadata: {
                  avatarDurationQuote: { estimatedSeconds: seconds, snapshot },
                },
              }
            : {}),
          submissionIntentProvider: ByokProvider.REPLICATE,
        }),
      reject: (ingredientId) =>
        this.releaseOutput(ingredientId, input.organizationId),
      releasePool: () => this.generationBilling.releasePool(request),
    };
  }

  /**
   * The longest video this job can return, in whole seconds. A source that
   * cannot be measured is refused, so the hold is never short by a guess.
   */
  private async longestOutputSeconds(
    input: VideoLipSyncFundingInput,
  ): Promise<number> {
    const measured = await this.findSeconds(
      input.audioIngredientId,
      input.organizationId,
    );
    if (measured === undefined)
      throw new BadRequestException(
        'Add a saved narration with a known length to price this lip-sync.',
      );
    if (!isClipLengthBilled(input.syncMode)) return Math.ceil(measured);
    const clip = await this.avatarBilling.measureIngredientSeconds({
      ingredientId: input.videoIngredientId,
      mediaType: 'video',
      mediaUrl: input.videoUrl,
      organizationId: input.organizationId,
    });
    if (clip === undefined)
      throw new BadRequestException(
        'The video length could not be measured, so this lip-sync cannot be priced.',
      );
    return Math.ceil(Math.max(measured, clip));
  }

  private async findSeconds(
    ingredientId: string,
    organizationId: string,
  ): Promise<number | undefined> {
    const media = await this.prisma.ingredient.findFirst({
      select: { metadata: { select: { duration: true } } },
      where: { id: ingredientId, isDeleted: false, organizationId },
    });
    return readAvatarDurationSeconds(media?.metadata?.duration);
  }

  private async releaseOutput(
    ingredientId: string,
    organizationId: string,
  ): Promise<void> {
    try {
      await this.generationBilling.releaseOutput(ingredientId, organizationId);
    } catch (error: unknown) {
      this.loggerService.error(
        'WorkflowLipSyncFundingService output hold release failed',
        error,
        { ingredientId, organizationId },
      );
    }
  }
}
