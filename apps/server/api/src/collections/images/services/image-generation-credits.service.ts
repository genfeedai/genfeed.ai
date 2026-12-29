import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import {
  buildFalImageQuoteProviderInput,
  buildImageQuoteProviderInput,
} from '@api/collections/images/services/image-generation-prompt-settings.util';
import {
  isNativeImageBatch,
  resolveImageBillableOutputs,
} from '@api/collections/images/services/image-generation-provider.util';
import { ImageGenerationProviderRegistryService } from '@api/collections/images/services/image-generation-provider-registry.service';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import type { RequestWithContext as Request } from '@api/common/middleware/request-context.middleware';
import {
  assertApprovedGenerationQuote,
  generationQuoteIdentityHash,
} from '@api/helpers/utils/credits/approved-generation-quote.util';
import {
  applyByokBypass,
  commitDeferredCredits,
  type DeferredCreditsRequest,
  isDeferredCreditsRequest,
} from '@api/helpers/utils/credits/generation-credit-cost.util';
import {
  hasGenerationSourceActionId,
  reserveGenerationRequestCredits,
} from '@api/helpers/utils/credits/generation-credit-reservation.util';
import {
  createInsufficientCreditsException,
  rethrowReservationFailure,
} from '@api/helpers/utils/credits/insufficient-credits.util';
import type { KleinGrants } from '@api/helpers/utils/credits/klein-reference.util';
import { ByokService } from '@api/services/byok/byok.service';
import { resolveModelByokKey } from '@api/services/byok/byok-provider-map.util';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { ModelCategory } from '@genfeedai/contracts';
import {
  isFlux3ImageModel,
  isImageEditModel,
} from '@genfeedai/contracts/constants';
import type { ModelBillableQuoteSnapshot } from '@genfeedai/contracts/interfaces';
import { buildPricingAuditStamp } from '@genfeedai/pricing';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, Injectable } from '@nestjs/common';

@Traced()
@Injectable()
export class ImageGenerationCreditsService {
  constructor(
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly modelsService: ModelsService,
    private readonly providerRegistry: ImageGenerationProviderRegistryService,
    private readonly byokService: ByokService,
    private readonly modelCreditQuote: ModelCreditQuoteService,
    private readonly promptBuilderService: PromptBuilderService,
  ) {}

  async quoteCredits(
    dto: CreateImageDto,
    model: string,
    organizationId: string,
    providerInput?: Record<string, unknown>,
  ) {
    const { requiredCredits, resolvedModelDoc, modelQuote } =
      await this.resolveRequiredCredits(
        dto,
        model,
        organizationId,
        providerInput,
      );
    if (
      !resolvedModelDoc ||
      resolvedModelDoc.key !== model ||
      !resolvedModelDoc.isActive ||
      resolvedModelDoc.isDeleted ||
      resolvedModelDoc.category !==
        (isImageEditModel(model)
          ? ModelCategory.IMAGE_EDIT
          : ModelCategory.IMAGE) ||
      !this.providerRegistry.supports(model, resolvedModelDoc.provider)
    ) {
      throw new ConflictException(
        'The selected image model is unavailable for an exact quote.',
      );
    }
    const byok = await resolveModelByokKey(
      this.byokService,
      organizationId,
      model,
      modelQuote.provider,
    );
    return {
      unitCredits: requiredCredits,
      billingMode: byok ? ('byok' as const) : ('credits' as const),
      provider: byok?.provider ?? modelQuote.provider,
      pricingHash: this.quoteHash(modelQuote),
    };
  }

  async assertApprovedQuote(
    dto: CreateImageDto,
    model: string,
    organizationId: string,
    request: Request,
  ): Promise<void> {
    const approved = (request as unknown as DeferredCreditsRequest)
      .creditsConfig?.approvedImageQuote;
    if (!approved) return;
    if (approved.model !== model)
      throw new ConflictException(
        'The approved image model changed. Request a fresh quote.',
      );
    const actual = await this.quoteCredits(dto, model, organizationId);
    if (
      actual.unitCredits !== approved.unitCredits ||
      actual.billingMode !== approved.billingMode ||
      actual.pricingHash !== approved.pricingHash
    ) {
      throw new ConflictException(
        'Image pricing or billing mode changed. Request a fresh quote.',
      );
    }
  }

  async ensureDeferredCredits(
    createImageDto: CreateImageDto,
    model: string,
    organization: string,
    request: Request,
    providerInput?: Record<string, unknown>,
    kleinGrants?: KleinGrants,
  ): Promise<void> {
    const reqWithCredits = request as unknown as DeferredCreditsRequest;
    if (!isDeferredCreditsRequest(reqWithCredits)) {
      return;
    }

    if (
      reqWithCredits.creditsConfig?.approvedImageQuote?.model !== undefined &&
      reqWithCredits.creditsConfig.approvedImageQuote.model !== model
    )
      throw new ConflictException(
        'The approved image model changed. Request a fresh quote.',
      );
    const { requiredCredits, resolvedModelDoc, modelQuote } =
      await this.resolveRequiredCredits(
        createImageDto,
        model,
        organization,
        providerInput,
        kleinGrants,
      );
    const byok = await resolveModelByokKey(
      this.byokService,
      organization,
      model,
      modelQuote.provider,
    );
    if (
      !byok &&
      createImageDto.maximumImageCredits !== undefined &&
      requiredCredits > createImageDto.maximumImageCredits
    )
      throw new ConflictException(
        'The image price changed. Review the new price before generating.',
      );
    assertApprovedGenerationQuote(
      reqWithCredits.creditsConfig?.approvedGenerationQuote,
      modelQuote,
      Boolean(byok),
    );
    const approved = reqWithCredits.creditsConfig?.approvedImageQuote;
    if (approved) {
      const pricingHash = this.quoteHash(modelQuote);
      if (
        !resolvedModelDoc ||
        resolvedModelDoc.key !== model ||
        !resolvedModelDoc.isActive ||
        resolvedModelDoc.isDeleted ||
        resolvedModelDoc.category !==
          (isImageEditModel(model)
            ? ModelCategory.IMAGE_EDIT
            : ModelCategory.IMAGE) ||
        !this.providerRegistry.supports(model, resolvedModelDoc.provider) ||
        model !== approved.model ||
        requiredCredits !== approved.unitCredits ||
        (byok ? 'byok' : 'credits') !== approved.billingMode ||
        pricingHash !== approved.pricingHash
      ) {
        throw new ConflictException(
          'Image pricing, model or billing mode changed. Request a fresh quote.',
        );
      }
    }
    if (
      !byok &&
      !hasGenerationSourceActionId(request) &&
      !(await this.creditsUtilsService.checkOrganizationCreditsAvailable(
        organization,
        requiredCredits,
      ))
    ) {
      const balance =
        await this.creditsUtilsService.getOrganizationCreditsBalance(
          organization,
        );
      throw createInsufficientCreditsException(requiredCredits, balance);
    }
    commitDeferredCredits(
      reqWithCredits,
      requiredCredits,
      model,
      resolvedModelDoc ? buildPricingAuditStamp(resolvedModelDoc) : undefined,
    );
    reqWithCredits.creditsConfig = {
      ...reqWithCredits.creditsConfig,
      modelQuote,
    };
    if (byok) {
      applyByokBypass(reqWithCredits, byok);
      return;
    }

    try {
      await reserveGenerationRequestCredits({
        amount: requiredCredits,
        creditsUtilsService: this.creditsUtilsService,
        organizationId: organization,
        request,
      });
    } catch (error: unknown) {
      await rethrowReservationFailure(error, requiredCredits, () =>
        this.creditsUtilsService.getOrganizationCreditsBalance(organization),
      );
    }
  }

  private quoteHash(snapshot: ModelBillableQuoteSnapshot): string {
    return generationQuoteIdentityHash(snapshot);
  }

  private async resolveRequiredCredits(
    createImageDto: CreateImageDto,
    model: string,
    organizationId: string,
    providerInput?: Record<string, unknown>,
    kleinGrants?: KleinGrants,
  ) {
    const resolvedModelDoc = await this.modelsService.findOne({ key: model });
    const provider = this.providerRegistry.providerFor(
      model,
      resolvedModelDoc?.provider,
    );
    if (!provider)
      throw new ConflictException(
        'The selected image provider is unavailable.',
      );
    const outputs = resolveImageBillableOutputs(
      provider,
      createImageDto.outputs ?? 1,
    );
    const modelQuote = await this.modelCreditQuote.quoteSnapshotByKey(model, {
      ...(kleinGrants ? { kleinGrants } : {}),
      organizationId,
      provider,
      providerInput:
        providerInput ??
        (provider === 'replicate' && !isImageEditModel(model)
          ? await buildImageQuoteProviderInput(
              this.promptBuilderService,
              model,
              {
                ...createImageDto,
                height: createImageDto.height || 1080,
                width: createImageDto.width || 1920,
              },
              resolvedModelDoc?.providerInputSchema,
            )
          : provider === 'fal' && !isImageEditModel(model)
            ? buildFalImageQuoteProviderInput(model, createImageDto.quality)
            : undefined),
      height: createImageDto.height || 1080,
      width: createImageDto.width || 1920,
      outputs,
      requests: isNativeImageBatch(model, provider) ? 1 : outputs,
      ...(isFlux3ImageModel(model)
        ? { selectors: { resolution: createImageDto.resolution ?? '1k' } }
        : createImageDto.quality !== undefined
          ? { selectors: { quality: createImageDto.quality } }
          : {}),
    });
    return {
      requiredCredits: modelQuote.credits,
      resolvedModelDoc,
      modelQuote,
    };
  }
}
