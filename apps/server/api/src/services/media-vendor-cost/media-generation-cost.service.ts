import { ModelsService } from '@api/collections/models/services/models.service';
import { baseModelKey } from '@api/collections/models/utils/model-key.util';
import {
  generationQuoteGroupMetadataSchema,
  generationQuoteGroupReceiptSchema,
} from '@api/helpers/utils/credits/generation-quote-group.schema';
import { ByokService } from '@api/services/byok/byok.service';
import { resolveModelByokProvider } from '@api/services/byok/byok-provider-map.util';
import { MediaVendorCostLedgerService } from '@api/services/media-vendor-cost/media-vendor-cost-ledger.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type {
  IMediaGenerationCostContext,
  ModelBillableQuoteSnapshot,
} from '@genfeedai/contracts/interfaces';
import {
  computeMediaVendorCostMicros,
  quoteModelBillablePricing,
  resolveProviderCostUnits,
} from '@genfeedai/pricing';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

type CostModel = NonNullable<Awaited<ReturnType<ModelsService['findOne']>>>;

type CostIngredient = {
  generationBilling?: unknown;
  metadata?: { externalProvider?: string | null } | null;
} | null;

/**
 * Records what a finalized media generation actually cost the platform,
 * mirroring the LLM vendor-cost ledger (#2361) for image/video/music paths.
 *
 * Called from the webhook finalize choke point with the realized output
 * (actual duration/dimensions, not the requested ones). BYOK generations are
 * recorded with vendorCostMicros = 0. Best-effort by contract: any failure is
 * logged and swallowed so the ledger can never break a generation.
 *
 * The webhook finalize and synchronous image completion paths both call this
 * service. MediaVendorCostLedgerService de-duplicates them by organization +
 * ingredient so retries cannot inflate agency reports.
 */
@Traced()
@Injectable()
export class MediaGenerationCostService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly modelsService: ModelsService,
    private readonly byokService: ByokService,
    private readonly ledgerService: MediaVendorCostLedgerService,
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
  ) {}

  async recordGenerationCost(
    context: IMediaGenerationCostContext,
  ): Promise<void> {
    try {
      if (
        context.organizationId &&
        (await this.prisma.crunGenerationTask.findFirst({
          where: {
            ingredientId: context.ingredientId,
            organizationId: context.organizationId,
            isDeleted: false,
          },
          select: { id: true },
        }))
      )
        return; // Crun finalizer records authenticated frozen receipts.
      if (!context.organizationId || !context.modelKey) {
        this.logger.debug(
          `${this.constructorName} skipping ledger row — missing org or model`,
          {
            hasModelKey: Boolean(context.modelKey),
            hasOrganizationId: Boolean(context.organizationId),
            ingredientId: context.ingredientId,
          },
        );
        return;
      }

      const ingredient = await this.prisma.ingredient.findFirst({
        where: {
          id: context.ingredientId,
          organizationId: context.organizationId,
          isDeleted: false,
        },
        select: {
          generationBilling: true,
          metadata: { select: { externalProvider: true } },
        },
      });
      const quote = await this.readHeldQuote(
        context.organizationId,
        ingredient,
      );
      if (quote?.routedDispatch) {
        await this.recordRoutedGenerationCost(
          context,
          context.organizationId,
          context.modelKey,
          quote,
          quote.routedDispatch,
          ingredient?.metadata?.externalProvider,
        );
        return;
      }
      let model = await this.modelsService.findOne({
        key: baseModelKey(context.modelKey),
      });
      if (!model) {
        this.logger.debug(
          `${this.constructorName} skipping ledger row — unknown model`,
          { ingredientId: context.ingredientId, modelKey: context.modelKey },
        );
        return;
      }

      if (
        ingredient?.metadata?.externalProvider &&
        ingredient.metadata.externalProvider !== model.provider
      ) {
        model = await this.resolveActualProviderModel(
          context.organizationId,
          model,
          ingredient.metadata.externalProvider,
        );
      }
      await this.recordModelGenerationCost(
        context,
        context.organizationId,
        context.modelKey,
        model,
        quote,
      );
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName} failed to record media vendor cost`,
        { error, ingredientId: context.ingredientId },
      );
    }
  }

  /** The quote frozen on the hold that paid for this output, if it has one. */
  private async readHeldQuote(
    organizationId: string,
    ingredient: CostIngredient,
  ): Promise<ModelBillableQuoteSnapshot | null> {
    const receipt = generationQuoteGroupReceiptSchema.safeParse(
      ingredient?.generationBilling,
    );
    if (!receipt.success) return null;
    const hold = await this.prisma.creditReservation.findFirst({
      where: {
        id: receipt.data.reservationId,
        organizationId,
        isDeleted: false,
      },
      select: { metadata: true },
    });
    const metadata = generationQuoteGroupMetadataSchema.safeParse(
      hold?.metadata,
    );
    return metadata.success ? metadata.data.modelQuote : null;
  }

  /** Records a generation that was routed through a frozen provider quote. */
  private async recordRoutedGenerationCost(
    context: IMediaGenerationCostContext,
    organizationId: string,
    modelKey: string,
    quote: ModelBillableQuoteSnapshot,
    route: NonNullable<ModelBillableQuoteSnapshot['routedDispatch']>,
    actualProvider: string | null | undefined,
  ): Promise<void> {
    const cost =
      actualProvider === route.provider
        ? quote.providerCostUsd
        : route.fallback && actualProvider === route.fallback.provider
          ? route.fallback.providerCostUsd
          : null;
    if (cost === null || cost === undefined || !actualProvider)
      throw new Error(
        'Routed generation has no matching frozen provider-cost evidence',
      );
    await this.ledgerService.record({
      brandId: context.brandId ?? null,
      category: context.category,
      ingredientId: context.ingredientId,
      isByok: false,
      model: modelKey,
      organizationId,
      pricingType: 'flat',
      provider: actualProvider,
      units: 1,
      vendorCostMicros: Math.round(
        (cost * 1000000) / (quote.quantities.outputs ?? 1),
      ),
      costEvidence: 'calculated',
      pricingSnapshot: {
        offerId:
          actualProvider === route.provider
            ? route.offerId
            : (route.fallback?.offerId ?? null),
        customerQuotedCredits: quote.credits,
        quotedProviderCostUsd: cost,
      },
    });
  }

  /**
   * One output's provider cost at the price its hold froze: the variant that
   * ran, at the size and length it returned. A measured value the rate sheet
   * cannot price (a list price per clip length) keeps the quoted cost. Null
   * when the quote carries no provider price or belongs to another model.
   */
  private resolveFrozenOutputCostUsd(
    quote: ModelBillableQuoteSnapshot | null,
    model: CostModel,
    context: IMediaGenerationCostContext,
  ): number | null {
    if (
      !quote?.providerCostUsd ||
      quote.modelKey !== model.key ||
      quote.provider !== model.provider
    )
      return null;
    const { duration, height, width } = quote.quantities;
    const realized = quoteModelBillablePricing(
      quote.pricingProfile,
      {
        ...quote.quantities,
        duration: duration && (context.durationSeconds || duration),
        height: height && (context.height || height),
        modelKey: quote.modelKey,
        provider: quote.provider,
        width: width && (context.width || width),
      },
      quote.marginMultiplier,
      quote.quotedAt,
      { kind: 'frozen' },
    );
    const cost =
      realized.status === 'priced'
        ? realized.snapshot.providerCostUsd
        : quote.providerCostUsd;
    return cost === null ? null : cost / (quote.quantities.outputs ?? 1);
  }

  /** Swaps in the execution model of the provider that actually ran. */
  private async resolveActualProviderModel(
    organizationId: string,
    model: CostModel,
    actualProvider: string,
  ): Promise<CostModel> {
    const offer = await this.prisma.modelProviderOffer.findFirst({
      where: {
        modelId: model.id,
        executionModel: {
          is: {
            provider: actualProvider,
            isDeleted: false,
            OR: [{ organizationId }, { organizationId: null }],
          },
        },
      },
      select: { executionModel: { select: { key: true } } },
    });
    if (!offer) throw new Error('Actual provider has no model association');
    const registration = await this.modelsService.findOne({
      key: offer.executionModel.key,
    });
    if (!registration) throw new Error('Provider registration is unavailable');
    return registration;
  }

  private async recordModelGenerationCost(
    context: IMediaGenerationCostContext,
    organizationId: string,
    modelKey: string,
    model: CostModel,
    quote: ModelBillableQuoteSnapshot | null,
  ): Promise<void> {
    const byokProvider = resolveModelByokProvider(modelKey, model.provider);
    const isByok = byokProvider
      ? await this.byokService.isByokActiveForProvider(
          organizationId,
          byokProvider,
        )
      : false;

    const unitOptions = {
      duration: context.durationSeconds ?? undefined,
      height: context.height ?? undefined,
      width: context.width ?? undefined,
    };
    const units = resolveProviderCostUnits(
      model.pricingType,
      model.defaultDuration,
      unitOptions,
    );
    const frozenCostUsd = isByok
      ? null
      : this.resolveFrozenOutputCostUsd(quote, model, context);
    const vendorCostMicros = isByok
      ? 0
      : frozenCostUsd !== null
        ? Math.round(frozenCostUsd * 1_000_000)
        : computeMediaVendorCostMicros(model, unitOptions);

    await this.ledgerService.record({
      realizedDurationSeconds: context.durationSeconds,
      realizedWidth: context.width,
      realizedHeight: context.height,
      costEvidence: isByok
        ? 'byok'
        : frozenCostUsd !== null ||
            (typeof model.providerCostUsd === 'number' &&
              model.providerCostUsd > 0 &&
              (model.pricingType !== 'per-second' ||
                (context.durationSeconds ?? 0) > 0) &&
              (model.pricingType !== 'per-megapixel' ||
                ((context.width ?? 0) > 0 && (context.height ?? 0) > 0)))
          ? 'calculated'
          : 'unknown',
      brandId: context.brandId ?? null,
      category: context.category,
      ingredientId: context.ingredientId,
      isByok,
      model: modelKey,
      organizationId,
      pricingType: model.pricingType ?? null,
      provider: byokProvider ?? model.provider ?? 'unknown',
      units,
      vendorCostMicros,
      ...(quote && frozenCostUsd !== null
        ? {
            pricingSnapshot: {
              customerQuotedCredits: quote.credits,
              quotedProviderCostUsd: quote.providerCostUsd,
              rateVersion: quote.rateVersion,
            },
          }
        : {}),
    });
  }
}
