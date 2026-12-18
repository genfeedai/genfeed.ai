import { ModelsService } from '@api/collections/models/services/models.service';
import { parseContractReviewedPricing } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import { initialContractReviewStatus } from '@api/collections/models/utils/model-provider-contract-status.util';
import { ModelProvider } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { toPrismaJson } from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { Injectable } from '@nestjs/common';
import { normalizeFalPrice } from '@workers/crons/fal-model-watcher/fal-pricing';
import type { IFalModel } from '@workers/interfaces/model-discovery.interface';
import {
  FAL_ESTIMATE_PRICING_SOURCE,
  type FalPriceEstimator,
} from '@workers/services/fal-estimate-pricing.util';
import {
  type FalCandidateContract,
  hasRejectedFalTiers,
  holdUnreviewedFlatPrice,
  prepareFalModelContract,
  priceFromFalEstimates,
} from '@workers/services/fal-model-contract.util';
import { observeFalRateSheet } from '@workers/services/fal-rate-sheet-observation.util';
import {
  recordModelPriceObservation,
  recordObservedPriceChange,
} from '@workers/services/model-price-observation.util';
import type {
  ModelPriceChangeAlert,
  ModelPricingUnavailableAlert,
} from '@workers/services/model-pricing-alerts.util';
import {
  assessRateChangeUrgency,
  compareProviderRates,
  loadReviewedRateContract,
  markRateReview,
  type RateComparison,
  reviewedSchemaRepair,
} from '@workers/services/provider-rate-sync.util';

export interface FalSyncModelRecord {
  endpoint: string;
  id: string;
  isActive: boolean;
  isFree?: boolean;
  key?: string;
  lifecycle?: string | null;
  provider: string;
  providerSyncFailureCode?: string | null;
  reviewedProviderContractVersion?: string | null;
}

export interface FalContractSyncResult {
  drifted: boolean;
  /** Set when the observed rates differ from the reviewed ones. */
  priceChange?: ModelPriceChangeAlert;
  quarantined: boolean;
  /** Set when a reviewed model's rates could not be read from the refresh. */
  refreshFailure?: ModelPricingUnavailableAlert;
  version: string;
}

/** Prefix the pricing attention classifier reads as "refresh reached it, no readable rate". */
const FAL_RATE_UNVERIFIABLE_CODE = 'rates_unavailable:fal_rate_unverifiable';
const FAL_PRICING_SOURCE_URL = 'https://api.fal.ai/v1/models/pricing';

@Injectable()
export class FalModelContractSyncService {
  constructor(private readonly modelsService: ModelsService) {}

  /**
   * Refresh one endpoint. Reviewed prices are never replaced or expired by a
   * sync: identical observed rates re-verify the reviewed contract, different
   * ones become a pending candidate for an operator and keep the model active
   * and charging the approved rate.
   */
  async synchronizeModel(
    model: FalSyncModelRecord,
    providerModel: IFalModel,
    rawPrices: Array<Record<string, unknown>>,
    estimate: FalPriceEstimator,
    now = new Date(),
  ): Promise<FalContractSyncResult> {
    const prisma = this.modelsService.prisma;
    const modelKey = model.key ?? providerModel.endpoint_id;
    const reviewed = await loadReviewedRateContract(prisma, {
      ...model,
      provider: ModelProvider.FAL,
    });
    const { candidate, observed } = await this.readCandidateRates(
      model,
      providerModel,
      prepareFalModelContract(providerModel, rawPrices, now),
      reviewed,
      estimate,
      now,
    );
    const sheet = reviewed
      ? observeFalRateSheet(
          reviewed.contract.pricing,
          reviewed.pricing,
          rawPrices.map(normalizeFalPrice),
        )
      : ({ status: 'not-rate-sheet' } as const);
    if (sheet.status === 'unverifiable') {
      // Fal's API cannot state these reviewed rates; they stay as reviewed.
      await this.markRatesUnverifiable(model.id);
      return {
        drifted: false,
        quarantined: candidate.mappingStatus === 'quarantined',
        version: candidate.version,
      };
    }
    const comparison: RateComparison | null =
      sheet.status === 'confirmed'
        ? { status: 'unchanged' }
        : sheet.status === 'changed' && reviewed
          ? compareProviderRates(reviewed.pricing, sheet.pricing)
          : reviewed && observed
            ? compareProviderRates(reviewed.pricing, observed)
            : null;

    if (reviewed && comparison?.status === 'unchanged') {
      await this.confirmUnchangedRates(
        model.id,
        providerModel.endpoint_id,
        reviewed,
        candidate,
        now,
      );
      return { drifted: false, quarantined: false, version: candidate.version };
    }

    const contract = await this.upsertCandidate(
      model.id,
      providerModel.endpoint_id,
      candidate,
      now,
    );

    const quarantined = candidate.mappingStatus === 'quarantined';

    if (reviewed && comparison?.status === 'changed') {
      await markRateReview(prisma, model.id, candidate.version, now);
      const changedRates =
        sheet.status === 'changed'
          ? sheet.pricing.rates
          : (observed?.rates ?? []);
      await recordObservedPriceChange(prisma, {
        contractVersion: candidate.version,
        endpoint: providerModel.endpoint_id,
        modelId: model.id,
        observedAt: now,
        observedRates: changedRates,
        provider: ModelProvider.FAL,
        reviewedRates: reviewed.pricing.rates,
        sourceUrl: FAL_PRICING_SOURCE_URL,
      });
      return {
        drifted: true,
        priceChange: {
          changes: comparison.changes,
          modelKey,
          pendingRateHash: comparison.pendingRateHash,
          provider: ModelProvider.FAL,
          sourceUrl: FAL_PRICING_SOURCE_URL,
          ...assessRateChangeUrgency(comparison.changes),
        },
        quarantined,
        version: contract.version,
      };
    }

    if (reviewed) {
      // Reviewed rates exist but this refresh produced none we can read.
      const reason = `rates_unavailable:${candidate.unsupportedReason ?? 'unreadable'}`;
      await this.markSyncFailed(model.id, reason, now);
      return {
        drifted: false,
        quarantined,
        refreshFailure: {
          code: reason,
          modelKey,
          provider: ModelProvider.FAL,
          reason: `The fal price refresh produced no readable rate (${reason}); the last approved rate keeps charging.`,
        },
        version: contract.version,
      };
    }

    if (model.reviewedProviderContractVersion === candidate.version) {
      // The exact contract that was reviewed, on evidence without readable rates.
      await this.markFresh(model.id, now);
      return { drifted: false, quarantined: false, version: contract.version };
    }

    // tenant-scope-ignore: provider model rows are platform catalog data matched by the id just read in this sync, not tenant data
    await prisma.model.update({
      data: {
        pendingProviderContractVersion: candidate.version,
        providerPricingSyncedAt: now,
        providerSchemaSyncedAt: now,
        providerSyncFailedAt: null,
        providerSyncFailureCode: null,
        providerSyncStatus: quarantined ? 'quarantined' : 'review_required',
      },
      where: { id: model.id },
    });
    return { drifted: false, quarantined, version: contract.version };
  }

  /** The contract this refresh proposes, and its rates when they are readable. */
  private async readCandidateRates(
    model: FalSyncModelRecord,
    providerModel: IFalModel,
    prepared: FalCandidateContract,
    reviewed: Awaited<ReturnType<typeof loadReviewedRateContract>>,
    estimate: FalPriceEstimator,
    now: Date,
  ) {
    const isEstimatePriced =
      isRecord(reviewed?.contract.pricing) &&
      reviewed.contract.pricing.source === FAL_ESTIMATE_PRICING_SOURCE;
    // Only drafts and models already priced from estimates are held and
    // estimated: any other reviewed model's price changes still reach the
    // operator as before.
    const candidate =
      reviewed && !isEstimatePriced
        ? prepared
        : await priceFromFalEstimates(
            providerModel.endpoint_id,
            holdUnreviewedFlatPrice(prepared),
            estimate,
            now,
          );
    const hasNoReadableRates =
      hasRejectedFalTiers(candidate) ||
      (isEstimatePriced && candidate.mappingStatus === 'quarantined');
    const observed = hasNoReadableRates
      ? null
      : parseContractReviewedPricing(
          {
            endpoint: model.endpoint,
            isFree: model.isFree ?? false,
            provider: ModelProvider.FAL,
          },
          {
            conditionalDimensions:
              candidate.conditionalDimensions as Prisma.JsonValue,
            discoveredAt: now,
            endpoint: providerModel.endpoint_id,
            lastSeenAt: now,
            pricing: candidate.pricing as unknown as Prisma.JsonValue,
            provider: ModelProvider.FAL,
            version: candidate.version,
          },
        );
    return { candidate, observed };
  }

  /** Roll forward verification and record a VERIFIED price ledger entry. */
  private async confirmUnchangedRates(
    modelId: string,
    endpoint: string,
    reviewed: NonNullable<Awaited<ReturnType<typeof loadReviewedRateContract>>>,
    candidate: FalCandidateContract,
    now: Date,
  ): Promise<void> {
    const prisma = this.modelsService.prisma;
    const reviewedPricing = reviewed.contract.pricing;
    await prisma.modelProviderContract.update({
      data: {
        lastSeenAt: now,
        ...(reviewedSchemaRepair(reviewed.contract, candidate) ?? {}),
        ...(isRecord(reviewedPricing)
          ? {
              pricing: toPrismaJson({
                ...reviewedPricing,
                verifiedAt: now.toISOString(),
              }),
            }
          : {}),
      },
      where: { id: reviewed.contract.id },
    });
    await this.markFresh(modelId, now);
    await recordModelPriceObservation(prisma, {
      contractVersion: reviewed.contract.version,
      endpoint,
      eventType: 'VERIFIED',
      modelId,
      observedAt: now,
      provider: ModelProvider.FAL,
      rates: reviewed.pricing.rates,
      sourceUrl: reviewed.pricing.sourceUrl ?? FAL_PRICING_SOURCE_URL,
    });
  }

  /**
   * The refresh reached the model but fal cannot confirm its reviewed rate.
   * Recording why keeps the admin page from calling it stale: the
   * verification timestamp stays put and no later run would move it.
   */
  private async markRatesUnverifiable(modelId: string): Promise<void> {
    const prisma = this.modelsService.prisma;
    // A pending candidate left by an earlier run read fal's single base price
    // as a change to the whole sheet. Nothing now supports it, so drop it.
    // tenant-scope-ignore: provider model rows are platform catalog data matched by the id just read in this sync, not tenant data
    await prisma.model.update({
      data: {
        pendingProviderContractVersion: null,
        providerSyncFailureCode: FAL_RATE_UNVERIFIABLE_CODE,
      },
      where: { id: modelId },
    });
    // tenant-scope-ignore: provider model rows are platform catalog data matched by the id just read in this sync, not tenant data
    await prisma.model.updateMany({
      data: { providerSyncStatus: 'fresh' },
      where: { id: modelId, providerSyncStatus: 'review_required' },
    });
  }

  private async markSyncFailed(
    modelId: string,
    reason: string,
    now: Date,
  ): Promise<void> {
    // tenant-scope-ignore: provider model rows are platform catalog data matched by the id just read in this sync, not tenant data
    await this.modelsService.prisma.model.update({
      data: {
        providerSyncFailedAt: now,
        providerSyncFailureCode: reason,
        providerSyncStatus: 'failed',
      },
      where: { id: modelId },
    });
  }

  /** The reviewed rates were confirmed by this refresh. */
  private async markFresh(modelId: string, now: Date): Promise<void> {
    // tenant-scope-ignore: provider model rows are platform catalog data matched by the id just read in this sync, not tenant data
    await this.modelsService.prisma.model.update({
      data: {
        pendingProviderContractVersion: null,
        providerPricingSyncedAt: now,
        providerSchemaSyncedAt: now,
        providerSyncFailedAt: null,
        providerSyncFailureCode: null,
        providerSyncStatus: 'fresh',
      },
      where: { id: modelId },
    });
  }

  private upsertCandidate(
    modelId: string,
    endpoint: string,
    candidate: FalCandidateContract,
    now: Date,
  ) {
    return this.modelsService.prisma.modelProviderContract.upsert({
      create: {
        billingUnit: candidate.billingUnit,
        conditionalDimensions:
          candidate.conditionalDimensions as Prisma.InputJsonValue,
        currency: candidate.currency,
        endpoint,
        inputSchema: candidate.inputSchema as Prisma.InputJsonValue,
        lastSeenAt: now,
        mappingStatus: candidate.mappingStatus,
        modelId,
        openapi: candidate.openapi as Prisma.InputJsonValue,
        openapiVersion: candidate.openapiVersion,
        outputSchema: candidate.outputSchema as Prisma.InputJsonValue,
        pricing: toPrismaJson(candidate.pricing),
        pricingType: candidate.pricingType,
        provider: ModelProvider.FAL,
        reviewStatus: initialContractReviewStatus(candidate.mappingStatus),
        schemaFamily: candidate.schemaFamily,
        unitPrice: candidate.unitPrice,
        unitPriceMicros: candidate.unitPriceMicros,
        unsupportedReason: candidate.unsupportedReason,
        version: candidate.version,
      },
      update: { lastSeenAt: now },
      where: {
        provider_endpoint_version: {
          endpoint,
          provider: ModelProvider.FAL,
          version: candidate.version,
        },
      },
    });
  }

  async recordFailure(
    code: string,
    now = new Date(),
    modelId?: string,
  ): Promise<void> {
    await this.modelsService.prisma.model.updateMany({
      data: {
        providerSyncFailedAt: now,
        providerSyncFailureCode: code,
        providerSyncStatus: 'failed',
      },
      where: {
        ...(modelId ? { id: modelId } : {}),
        isDeleted: false,
        organizationId: null,
        provider: ModelProvider.FAL,
      },
    });
  }
}
