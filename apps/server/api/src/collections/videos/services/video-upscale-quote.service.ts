import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import {
  assertSupportedVideoUpscaleOptions,
  videoUpscalePricingInput,
} from '@api/collections/videos/utils/video-upscale-options.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  type BrandRestrictedCaller,
  brandRestrictionWhere,
} from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { IngredientCategory } from '@genfeedai/contracts';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

export interface VideoUpscaleQuoteRequest {
  model: string;
  targetFps: number;
  targetResolution: string;
}

/**
 * What an upscale will cost, priced the way CreditsGuard prices the charge:
 * Both upscalers bill per second of the stored source video at the target
 * resolution and frame rate, so the picker can show the real amount before any spend.
 */
@Traced()
@Injectable()
export class VideoUpscaleQuoteService {
  constructor(
    private readonly modelCreditQuote: ModelCreditQuoteService,
    private readonly modelsService: ModelsService,
    private readonly prisma: PrismaService,
  ) {}

  async quote(
    caller: BrandRestrictedCaller & { organizationId: string },
    videoId: string,
    request: VideoUpscaleQuoteRequest,
  ): Promise<number> {
    const { organizationId } = caller;
    const { model, targetFps, targetResolution } = request;
    assertSupportedVideoUpscaleOptions(model, targetResolution, targetFps);

    const video = await this.prisma.ingredient.findFirst({
      select: { metadata: { select: { duration: true } } },
      where: scopedWhere(organizationId, {
        category: IngredientCategory.VIDEO,
        id: videoId,
        ...brandRestrictionWhere(caller),
      }),
    });
    if (!video) {
      throw new NotFoundException('Video', videoId);
    }

    const duration = video.metadata?.duration ?? 0;
    if (!(duration > 0)) {
      throw new BadRequestException(
        'The source video length is unknown, so this upscale cannot be priced.',
      );
    }

    const { providerInput, selectors } = videoUpscalePricingInput(
      model,
      targetFps,
      targetResolution,
    );
    const catalogModel = await this.modelsService.findOne({ key: model });
    const snapshot = await this.modelCreditQuote.quoteSnapshotByKey(model, {
      organizationId,
      outputs: 1,
      requests: 1,
      ...(catalogModel?.provider ? { provider: catalogModel.provider } : {}),
      duration,
      providerInput,
      selectors,
    });

    return snapshot.credits;
  }
}
