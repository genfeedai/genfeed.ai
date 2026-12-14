import { initialContractReviewStatus } from '@api/collections/models/utils/model-provider-contract-status.util';
import {
  prepareReplicateModelContract,
  type ReplicateCandidateContract,
  type ReplicateContractPricing,
} from '@workers/services/replicate-model-contract.util';

export type { ReplicateContractPricing } from '@workers/services/replicate-model-contract.util';

import { ModelsService } from '@api/collections/models/services/models.service';
import { ModelCategory, ModelProvider } from '@genfeedai/contracts';
import { isRuntimeBilledBrandVisionModel } from '@genfeedai/contracts/constants';
import type { ReviewedProviderPricing } from '@genfeedai/contracts/interfaces';
import { REPLICATE_PROMOTIONAL_PRICE_FAILURE } from '@genfeedai/pricing';
import type { Prisma } from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { Injectable } from '@nestjs/common';
import type { IReplicateModel } from '@workers/interfaces/model-discovery.interface';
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
  reviewedSchemaRepair,
} from '@workers/services/provider-rate-sync.util';

export interface ReplicateSyncModelRecord {
  category: string;
  cost?: number | null;
  endpoint: string;
  id: string;
  isActive: boolean;
  isDiscovered?: boolean | null;
  isFree?: boolean;
  key?: string;
  lifecycle?: string | null;
  pricingType?: string | null;
  providerCostUsd?: number | null;
  providerSyncFailureCode?: string | null;
  providerSyncStatus?: string | null;
  reviewStatus?: string | null;
  reviewedProviderContractVersion?: string | null;
}

/** A state the provider put a row in that no price refresh can change. */
export interface ReplicateProviderState {
  code: string;
  status: 'delisted' | 'failed' | 'removed';
}

export interface ReplicateContractSyncResult {
  drifted: boolean;
  /** Set when the observed rates differ from the reviewed ones. */
  priceChange?: ModelPriceChangeAlert;
  quarantined: boolean;
  /** Set when a reviewed model's rates could not be read from the refresh. */
  refreshFailure?: ModelPricingUnavailableAlert;
  version: string;
}

/** Replicate's billing config names no metric, only a priced "unit". */
const OPAQUE_BILLING_METRIC_FAILURE =
  'unmapped_metric:unspecified_billing_metric';

/**
 * Replicate exposes no version, and so no OpenAPI document, for some official
 * models (MiniMax H3). Their billing tiers are then read against the schema
 * the reviewed contract shipped with, instead of failing every refresh.
 */
function withReviewedSchemaFallback(
  providerModel: IReplicateModel,
  reviewedOpenapi: unknown,
): IReplicateModel {
  const observed = providerModel.latest_version?.openapi_schema;
  if (
    (isRecord(observed) && Object.keys(observed).length > 0) ||
    !isRecord(reviewedOpenapi) ||
    Object.keys(reviewedOpenapi).length === 0
  )
    return providerModel;
  return {
    ...providerModel,
    latest_version: {
      cog_version: providerModel.latest_version?.cog_version ?? '',
      created_at: providerModel.latest_version?.created_at ?? '',
      id: providerModel.latest_version?.id ?? '',
      ...providerModel.latest_version,
      openapi_schema: reviewedOpenapi,
    },
  };
}

@Injectable()
export class ReplicateModelContractSyncService {
  constructor(private readonly modelsService: ModelsService) {}

  /**
   * Refresh one endpoint. Reviewed prices are never replaced or expired by a
   * sync: identical observed rates re-verify the reviewed contract, different
   * ones become a pending candidate for an operator and keep the model active
   * and charging the approved rate.
   */
  async synchronizeModel(
    model: ReplicateSyncModelRecord,
    providerModel: IReplicateModel,
    category: ModelCategory,
    pricing: ReplicateContractPricing,
    now = new Date(),
  ): Promise<ReplicateContractSyncResult> {
    // The registry row's endpoint, which differs from the hosted model for an
    // alias row (FLUX.3 Edit); a contract only prices the row it matches.
    const endpoint =
      model.endpoint || `${providerModel.owner}/${providerModel.name}`;
    const modelKey = model.key ?? endpoint;
    const prisma = this.modelsService.prisma;
    const reviewed = await loadReviewedRateContract(prisma, {
      endpoint: model.endpoint,
      isFree: model.isFree,
      provider: ModelProvider.REPLICATE,
      reviewedProviderContractVersion: model.reviewedProviderContractVersion,
    });
    const candidate = prepareReplicateModelContract(
      endpoint,
      withReviewedSchemaFallback(providerModel, reviewed?.contract.openapi),
      category,
      pricing,
      now,
    );
    const observedPricing = this.observedPricing(candidate, now);
    const comparison =
      reviewed && observedPricing
        ? compareProviderRates(reviewed.pricing, observedPricing)
        : null;

    if (reviewed && comparison?.status === 'unchanged') {
      await this.confirmUnchangedRates(
        model.id,
        endpoint,
        reviewed,
        candidate,
        now,
      );
      return { drifted: false, quarantined: false, version: candidate.version };
    }

    const contract = await this.upsertCandidate(
      model.id,
      endpoint,
      candidate,
      now,
    );
    const quarantined = candidate.mappingStatus === 'quarantined';

    if (reviewed && comparison?.status === 'changed') {
      return await this.handleRateChange(
        model.id,
        modelKey,
        endpoint,
        reviewed,
        candidate,
        observedPricing,
        comparison,
        contract.version,
        quarantined,
        now,
      );
    }

    if (
      reviewed &&
      isRecord(reviewed.contract.pricing) &&
      reviewed.contract.pricing.source === 'provider-model-page' &&
      candidate.billingFailure === OPAQUE_BILLING_METRIC_FAILURE
    )
      // The page bills an unnamed "unit" (Topaz), so it cannot confirm or
      // contradict the reviewed sheet; the reviewed rate stays as reviewed.
      return { drifted: false, quarantined, version: contract.version };

    if (
      reviewed &&
      candidate.billingFailure === REPLICATE_PROMOTIONAL_PRICE_FAILURE
    ) {
      // A deliberate hold, not a failed refresh: the approved rate keeps
      // charging, and a pending rate an earlier refresh read from a
      // promotional page is not a price to approve.
      await this.markFresh(model.id, now);
      await this.recordPromotionalBlock(
        model.id,
        endpoint,
        reviewed,
        candidate.version,
        now,
      );
      return { drifted: false, quarantined, version: contract.version };
    }

    if (reviewed) {
      // Reviewed rates exist but this refresh produced none we can read.
      const code = `rates_unavailable:${candidate.billingFailure ?? 'no_billing_observation'}`;
      // tenant-scope-ignore: provider model rows are platform catalog data matched by the id just read in this sync, not tenant data
      await prisma.model.update({
        data: {
          providerSyncFailedAt: now,
          providerSyncFailureCode: code,
          providerSyncStatus: 'failed',
        },
        where: { id: model.id },
      });
      return {
        drifted: false,
        quarantined,
        refreshFailure: {
          code,
          modelKey,
          provider: ModelProvider.REPLICATE,
          reason: `The Replicate price refresh failed (${code}); the last approved rate keeps charging.`,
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
        providerSyncFailedAt: candidate.billingFailure ? now : null,
        providerSyncFailureCode: candidate.billingFailure
          ? `rates_unavailable:${candidate.billingFailure}`
          : null,
        providerSyncStatus: quarantined ? 'quarantined' : 'review_required',
      },
      where: { id: model.id },
    });

    return {
      drifted: false,
      quarantined,
      refreshFailure: this.priceMissingFailure(model, modelKey, candidate),
      version: contract.version,
    };
  }

  private async handleRateChange(
    modelId: string,
    modelKey: string,
    endpoint: string,
    reviewed: NonNullable<Awaited<ReturnType<typeof loadReviewedRateContract>>>,
    candidate: ReplicateCandidateContract,
    observedPricing: ReviewedProviderPricing | null,
    comparison: Extract<
      ReturnType<typeof compareProviderRates>,
      { status: 'changed' }
    >,
    version: string,
    quarantined: boolean,
    now: Date,
  ): Promise<ReplicateContractSyncResult> {
    const prisma = this.modelsService.prisma;
    await markRateReview(prisma, modelId, candidate.version, now);
    await recordObservedPriceChange(prisma, {
      contractVersion: candidate.version,
      endpoint,
      modelId,
      observedAt: now,
      observedRates: observedPricing?.rates ?? [],
      provider: ModelProvider.REPLICATE,
      reviewedRates: reviewed.pricing.rates,
      sourceUrl: candidate.observed?.sourceUrl ?? null,
    });
    return {
      drifted: true,
      priceChange: {
        changes: comparison.changes,
        modelKey,
        pendingRateHash: comparison.pendingRateHash,
        provider: ModelProvider.REPLICATE,
        sourceUrl: candidate.observed?.sourceUrl ?? null,
        ...assessRateChangeUrgency(comparison.changes),
      },
      quarantined,
      version,
    };
  }

  private async confirmUnchangedRates(
    modelId: string,
    endpoint: string,
    reviewed: NonNullable<Awaited<ReturnType<typeof loadReviewedRateContract>>>,
    candidate: ReplicateCandidateContract,
    now: Date,
  ): Promise<void> {
    const prisma = this.modelsService.prisma;
    const reviewedPricing = reviewed.contract.pricing;
    if (isRecord(reviewedPricing)) {
      await prisma.modelProviderContract.update({
        data: {
          lastSeenAt: now,
          ...(reviewedSchemaRepair(reviewed.contract, candidate) ?? {}),
          pricing: {
            ...reviewedPricing,
            verifiedAt: now.toISOString(),
          } as Prisma.InputJsonValue,
        },
        where: { id: reviewed.contract.id },
      });
    }
    await this.markFresh(modelId, now);
    await recordModelPriceObservation(prisma, {
      contractVersion: reviewed.contract.version,
      endpoint,
      eventType: 'VERIFIED',
      modelId,
      observedAt: now,
      provider: ModelProvider.REPLICATE,
      rates: reviewed.pricing.rates,
      sourceUrl:
        candidate.observed?.sourceUrl ?? reviewed.pricing.sourceUrl ?? null,
    });
  }

  private async recordPromotionalBlock(
    modelId: string,
    endpoint: string,
    reviewed: NonNullable<Awaited<ReturnType<typeof loadReviewedRateContract>>>,
    contractVersion: string,
    now: Date,
  ): Promise<void> {
    await recordModelPriceObservation(this.modelsService.prisma, {
      contractVersion,
      endpoint,
      eventType: 'PROMO_DETECTED',
      isPromotion: true,
      modelId,
      observedAt: now,
      provider: ModelProvider.REPLICATE,
      rates: reviewed.pricing.rates,
      sourceUrl: reviewed.pricing.sourceUrl ?? null,
    });
  }

  /**
   * An active model with no reviewed price is red: tell ops whether its rates
   * were read (ready to approve) or why they could not be. A model Replicate
   * bills by GPU runtime has no list price on its page by design; its hardware
   * rate lives on the registry row, so that is not an outage.
   */
  private priceMissingFailure(
    model: ReplicateSyncModelRecord,
    modelKey: string,
    candidate: ReplicateCandidateContract,
  ): ModelPricingUnavailableAlert | undefined {
    if (!model.isActive) return undefined;
    if (
      candidate.billingFailure === 'no_billing_config' &&
      isRuntimeBilledBrandVisionModel(modelKey)
    )
      return undefined;
    return {
      code: candidate.observed
        ? 'price_unapproved'
        : `rates_unavailable:${candidate.billingFailure ?? 'no_billing_observation'}`,
      modelKey,
      provider: ModelProvider.REPLICATE,
      reason: candidate.observed
        ? 'Price missing: provider rates were read and are ready to approve in admin'
        : `Price missing: provider rates could not be read (${candidate.billingFailure ?? 'no_billing_observation'})`,
    };
  }

  /** The rates this refresh read, shaped like a contract's pricing. */
  private observedPricing(
    candidate: ReplicateCandidateContract,
    now: Date,
  ): ReviewedProviderPricing | null {
    if (!candidate.observed) return null;
    return {
      currency: 'USD',
      rates: candidate.observed.rates,
      variantRules: candidate.observed.variantRules,
      invariantSelectors: candidate.observed.invariantSelectors,
      reviewStatus: 'pending',
      sourceUrl: candidate.observed.sourceUrl,
      verifiedAt: now.toISOString(),
      version: candidate.version,
    };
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
    candidate: ReplicateCandidateContract,
    now: Date,
  ) {
    return this.modelsService.prisma.modelProviderContract.upsert({
      create: {
        billingUnit: candidate.billingUnit,
        conditionalDimensions: {} as Prisma.InputJsonValue,
        currency: candidate.currency,
        endpoint,
        inputSchema: candidate.inputSchema as Prisma.InputJsonValue,
        lastSeenAt: now,
        mappingStatus: candidate.mappingStatus,
        modelId,
        openapi: candidate.openapi as Prisma.InputJsonValue,
        openapiVersion: candidate.openapiVersion,
        outputSchema: candidate.outputSchema as Prisma.InputJsonValue,
        pricing: candidate.pricing as Prisma.InputJsonValue,
        pricingType: candidate.pricingType,
        provider: ModelProvider.REPLICATE,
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
          provider: ModelProvider.REPLICATE,
          version: candidate.version,
        },
      },
    });
  }

  /**
   * Record that the provider delisted or removed a model, or that the row
   * names an endpoint the provider never hosted. Returns true the first time a
   * row enters the state, so the scan reports it once and stays quiet after.
   */
  async recordProviderState(
    model: ReplicateSyncModelRecord,
    state: ReplicateProviderState,
    now = new Date(),
  ): Promise<boolean> {
    if (model.providerSyncFailureCode === state.code) return false;
    await this.modelsService.prisma.model.updateMany({
      data: {
        providerSyncFailedAt: now,
        providerSyncFailureCode: state.code,
        providerSyncStatus: state.status,
      },
      where: {
        id: model.id,
        isDeleted: false,
        organizationId: null,
        provider: ModelProvider.REPLICATE,
      },
    });
    return true;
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
        provider: ModelProvider.REPLICATE,
      },
    });
  }
}
