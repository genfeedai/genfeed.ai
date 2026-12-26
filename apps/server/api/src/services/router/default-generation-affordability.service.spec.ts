import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import { DefaultGenerationAffordabilityService } from '@api/services/router/default-generation-affordability.service';
import { RouterService } from '@api/services/router/router.service';
import { ModelCategory } from '@genfeedai/contracts';
import { CLOUD_QUALITY_IMAGE_MODEL_KEY } from '@genfeedai/contracts/constants';
import {
  findReviewedRateSheetEntry,
  hashReviewedProviderRates,
} from '@genfeedai/pricing';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ServiceUnavailableException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const billing = vi.hoisted(() => ({ isEnabled: true }));

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  hasOrganizationBilling: () => billing.isEnabled,
}));

describe('DefaultGenerationAffordabilityService', () => {
  const resolveModelKey = vi.fn();
  const quoteByKey = vi.fn();
  const warn = vi.fn();
  const service = new DefaultGenerationAffordabilityService(
    { resolveModelKey } as unknown as RouterService,
    { quoteByKey } as unknown as ModelCreditQuoteService,
    createMockLogger({ warn }),
  );

  beforeEach(() => {
    vi.clearAllMocks();
    billing.isEnabled = true;
    resolveModelKey.mockResolvedValue({
      key: 'registry-default-image',
      source: 'registry-default',
    });
    quoteByKey.mockResolvedValue(12);
  });

  it('prices one image on the default model the registry resolves for the organization', async () => {
    await expect(
      service.getDefaultImageCredits('org-1', 'org-default-image'),
    ).resolves.toBe(12);

    expect(resolveModelKey).toHaveBeenCalledWith({
      candidates: ['org-default-image'],
      category: ModelCategory.IMAGE,
      organizationId: 'org-1',
    });
    expect(quoteByKey).toHaveBeenCalledWith('registry-default-image', {
      organizationId: 'org-1',
      outputs: 1,
    });
  });

  it('uses the standard fixed target and no references for a Klein default', async () => {
    const key = 'black-forest-labs/flux-2-klein-4b';
    resolveModelKey.mockResolvedValue({ key, source: 'registry-default' });
    quoteByKey.mockImplementationOnce(async (_key, input) =>
      input.providerInput.images.length === 0 &&
      input.providerInput.output_megapixels === '1'
        ? 2
        : null,
    );
    expect(await service.getDefaultImageCredits('org-1', key)).toBe(2);
  });

  it('prices a resolution-tiered default image at the tier the provider runs', async () => {
    const entry = findReviewedRateSheetEntry(
      'replicate',
      CLOUD_QUALITY_IMAGE_MODEL_KEY,
    );
    if (!entry) throw new Error('The default image model has no reviewed rate');
    const profile = {
      cost: 0,
      costPerUnit: null,
      hasPendingRate: false,
      isActive: true,
      isDeleted: false,
      isFree: false,
      key: CLOUD_QUALITY_IMAGE_MODEL_KEY,
      minCost: null,
      pricingType: 'flat',
      provider: entry.provider,
      providerCostUsd: null,
      rateVersion: hashReviewedProviderRates(entry.rates),
      requiredSelectorKeys: [],
      requiresReviewedRates: true,
      reviewedPricing: {
        currency: 'USD',
        invariantSelectors: entry.invariantSelectors,
        rates: [...entry.rates],
        reviewStatus: 'approved',
        sourceUrl: entry.sourceUrl,
        verifiedAt: entry.verifiedAt,
        version: hashReviewedProviderRates(entry.rates),
      },
    };
    const priced = new DefaultGenerationAffordabilityService(
      {
        resolveModelKey: async () => ({
          key: CLOUD_QUALITY_IMAGE_MODEL_KEY,
          source: 'registry-default',
        }),
      } as unknown as RouterService,
      new ModelCreditQuoteService({
        findBillablePricingProfile: async () => profile,
      } as unknown as ModelsService),
      createMockLogger({ warn }),
    );

    await expect(priced.getDefaultImageCredits('org-1')).resolves.toBe(6);
    await expect(
      priced.canAffordDefaultGeneration({
        balance: 5,
        organizationId: 'org-1',
      }),
    ).resolves.toBe(false);
  });

  it('can afford a generation when the balance covers one default image', async () => {
    await expect(
      service.canAffordDefaultGeneration({
        balance: 12,
        organizationId: 'org-1',
      }),
    ).resolves.toBe(true);
  });

  it('cannot afford a generation when credits are left but below the default image price', async () => {
    await expect(
      service.canAffordDefaultGeneration({
        balance: 11,
        organizationId: 'org-1',
      }),
    ).resolves.toBe(false);
  });

  it('cannot afford anything with an empty wallet, without pricing a model', async () => {
    await expect(
      service.canAffordDefaultGeneration({
        balance: 0,
        organizationId: 'org-1',
      }),
    ).resolves.toBe(false);
    expect(resolveModelKey).not.toHaveBeenCalled();
  });

  it('treats any credits left as affordable when the default price cannot be resolved', async () => {
    quoteByKey.mockRejectedValue(
      new ServiceUnavailableException('Exact model tariff is unavailable'),
    );

    await expect(
      service.canAffordDefaultGeneration({
        balance: 1,
        organizationId: 'org-1',
      }),
    ).resolves.toBe(true);
    expect(warn).toHaveBeenCalledWith(
      'Default image price is unavailable',
      expect.objectContaining({ organizationId: 'org-1' }),
    );
  });

  it('always affords generation on deployments without organization billing', async () => {
    billing.isEnabled = false;

    await expect(
      service.canAffordDefaultGeneration({
        balance: 0,
        organizationId: 'org-1',
      }),
    ).resolves.toBe(true);
    expect(quoteByKey).not.toHaveBeenCalled();
  });
});
