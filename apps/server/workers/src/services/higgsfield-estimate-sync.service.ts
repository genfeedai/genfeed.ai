import { initialContractReviewStatus } from '@api/collections/models/utils/model-provider-contract-status.util';
import {
  HIGGSFIELD_IMAGE_OUTPUT,
  HIGGSFIELD_VIDEO_OUTPUT,
} from '@api/services/integrations/higgsfield/helpers/higgsfield-output-schema.util';
import { ModelProvider } from '@genfeedai/contracts';
import { toPrismaJson } from '@genfeedai/prisma';
import { PrismaService } from '@libs/prisma/prisma.service';
import { Injectable } from '@nestjs/common';
import type {
  HiggsfieldEstimateSyncResult,
  IHiggsfieldEstimateTarget,
} from '@workers/interfaces/model-discovery.interface';
import { UnreadableEstimateError } from '@workers/services/estimate-sampling.util';
import { HiggsfieldEstimateClient } from '@workers/services/higgsfield-estimate.client';
import { observeHiggsfieldEstimatePricing } from '@workers/services/higgsfield-estimate-pricing.util';
import { hashProviderContract } from '@workers/services/provider-contract.util';
import { rateReviewData } from '@workers/services/provider-rate-sync.util';

/**
 * Stores the rates Higgsfield's estimates state as a contract waiting for
 * review. Only models that are off and never had an approved price are
 * written, and they stay off: an operator approves the rates first.
 */
@Injectable()
export class HiggsfieldEstimateSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly estimateClient: HiggsfieldEstimateClient,
  ) {}

  /** False without a platform key; the scan then leaves prices alone. */
  isAvailable(): boolean {
    return this.estimateClient.isConfigured();
  }

  async sync(
    target: IHiggsfieldEstimateTarget,
    now: Date,
  ): Promise<HiggsfieldEstimateSyncResult> {
    const { endpoint, inputSchema, sourceUrl } = target;
    try {
      if (!inputSchema)
        throw new UnreadableEstimateError('input_schema_unavailable');
      const pricing = await observeHiggsfieldEstimatePricing(
        { inputSchema, sourceUrl },
        (input) => this.estimateClient.estimate(endpoint, input),
        now,
      );
      await this.storeForReview(target, inputSchema, pricing, now);
      const [highest] = [...pricing.rates].sort(
        (a, b) => b.unitPriceUsd - a.unitPriceUsd,
      );
      if (!highest) throw new UnreadableEstimateError('estimate_without_rates');
      return {
        billingUnit: highest.unit,
        providerCostUsd: highest.unitPriceUsd,
        status: 'priced',
      };
    } catch (error: unknown) {
      if (!(error instanceof UnreadableEstimateError)) throw error;
      await this.markUnpriced(target.modelId, error.reason, now);
      return { reason: error.reason, status: 'unpriced' };
    }
  }

  private async storeForReview(
    target: IHiggsfieldEstimateTarget,
    inputSchema: Record<string, unknown>,
    pricing: Awaited<ReturnType<typeof observeHiggsfieldEstimatePricing>>,
    now: Date,
  ): Promise<void> {
    const { endpoint, isVideo, modelId } = target;
    const provider = ModelProvider.HIGGSFIELD;
    const outputSchema = isVideo
      ? HIGGSFIELD_VIDEO_OUTPUT
      : HIGGSFIELD_IMAGE_OUTPUT;
    const { currency, rates } = pricing;
    const version = hashProviderContract({
      endpoint,
      inputSchema,
      outputSchema,
      pricing: { currency, rates },
      provider,
    });
    const input = toPrismaJson(inputSchema);
    await this.prisma.modelProviderContract.upsert({
      create: {
        conditionalDimensions: [],
        currency,
        endpoint,
        inputSchema: input,
        lastSeenAt: now,
        mappingStatus: 'supported',
        modelId,
        openapi: toPrismaJson({
          components: { schemas: { Input: inputSchema, Output: outputSchema } },
          openapi: '3.1.0',
        }),
        outputSchema,
        pricing: toPrismaJson(pricing),
        provider,
        reviewStatus: initialContractReviewStatus('supported'),
        version,
      },
      update: { lastSeenAt: now },
      where: { provider_endpoint_version: { endpoint, provider, version } },
    });
    // An operator may switch the model on or approve a price during the scan.
    // tenant-scope-ignore: provider model rows are platform catalog data matched by the id just read in this sync, not tenant data
    await this.prisma.model.updateMany({
      data: { ...rateReviewData(version, now), providerInputSchema: input },
      where: {
        id: modelId,
        isActive: false,
        reviewedProviderContractVersion: null,
      },
    });
  }

  /** Rates already waiting for review stay; only the reason is recorded. */
  private async markUnpriced(
    modelId: string,
    reason: string,
    now: Date,
  ): Promise<void> {
    // tenant-scope-ignore: provider model rows are platform catalog data matched by the id just read in this sync, not tenant data
    await this.prisma.model.updateMany({
      data: {
        providerSyncFailedAt: now,
        providerSyncFailureCode: `rates_unavailable:${reason}`,
        providerSyncStatus: 'failed',
      },
      where: {
        id: modelId,
        isActive: false,
        reviewedProviderContractVersion: null,
      },
    });
  }
}
