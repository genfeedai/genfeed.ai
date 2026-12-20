import { parseContractReviewedPricing } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import type { ModelProviderContract } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { IHiggsfieldEstimateTarget } from '@workers/interfaces/model-discovery.interface';
import { HiggsfieldEstimateCredentialsError } from '@workers/services/higgsfield-estimate.client';
import { HiggsfieldEstimateSyncService } from '@workers/services/higgsfield-estimate-sync.service';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-20T00:00:00.000Z');
const TARGET: IHiggsfieldEstimateTarget = {
  endpoint: 'kling/v2',
  inputSchema: {
    properties: {
      duration: { enum: [5, 10], type: 'integer' },
      prompt: { type: 'string' },
    },
    required: ['prompt'],
  },
  isVideo: true,
  modelId: 'model-1',
  sourceUrl: 'https://docs.higgsfield.ai/docs/models/kling/v2.md',
};
/** Only a model that is off and was never approved may be written. */
const UNAPPROVED = {
  id: 'model-1',
  isActive: false,
  reviewedProviderContractVersion: null,
};

function createSync(estimate: (input: object) => Promise<number>) {
  const upsert = vi.fn().mockResolvedValue({});
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const service = new HiggsfieldEstimateSyncService(
    asPrismaService({
      model: { updateMany },
      modelProviderContract: { upsert },
    }),
    {
      estimate: (_endpoint: string, input: object) => estimate(input),
      isConfigured: () => true,
    } as never,
  );
  return { service, updateMany, upsert };
}

const perSecond = (rate: number) => async (input: object) =>
  rate * Number((input as { duration: number }).duration);

describe('HiggsfieldEstimateSyncService', () => {
  it('stores rates an operator can approve and leaves the model off', async () => {
    const { service, updateMany, upsert } = createSync(perSecond(0.1));

    await expect(service.sync(TARGET, NOW)).resolves.toEqual({
      billingUnit: 'second',
      providerCostUsd: 0.1,
      status: 'priced',
    });

    const { create } = upsert.mock.calls[0]?.[0] ?? {};
    expect(create.reviewStatus).toBe('pending');
    expect(
      parseContractReviewedPricing(
        { endpoint: 'kling/v2', isFree: false, provider: 'higgsfield' },
        create as ModelProviderContract,
      )?.rates,
    ).toEqual([expect.objectContaining({ unit: 'second', unitPriceUsd: 0.1 })]);

    const [{ data, where }] = updateMany.mock.calls[0] ?? [];
    expect(where).toEqual(UNAPPROVED);
    expect(data).toMatchObject({
      pendingProviderContractVersion: create.version,
      providerInputSchema: TARGET.inputSchema,
      providerSyncStatus: 'review_required',
    });
    expect(data).not.toHaveProperty('isActive');
    expect(data).not.toHaveProperty('reviewedProviderContractVersion');
  });

  it('keeps one version while the rates stay the same', async () => {
    const versionOf = async (rate: number, now: Date) => {
      const { service, upsert } = createSync(perSecond(rate));
      await service.sync(TARGET, now);
      return upsert.mock.calls[0]?.[0].create.version;
    };
    const first = await versionOf(0.1, NOW);

    expect(await versionOf(0.1, new Date('2026-12-27T00:00:00.000Z'))).toBe(
      first,
    );
    expect(await versionOf(0.2, NOW)).not.toBe(first);
  });

  it('records why a model has no price without dropping a pending one', async () => {
    const { service, updateMany, upsert } = createSync(perSecond(0.1));

    await expect(
      service.sync({ ...TARGET, inputSchema: null }, NOW),
    ).resolves.toEqual({
      reason: 'input_schema_unavailable',
      status: 'unpriced',
    });

    expect(upsert).not.toHaveBeenCalled();
    expect(updateMany.mock.calls[0]?.[0]).toEqual({
      data: {
        providerSyncFailedAt: NOW,
        providerSyncFailureCode: 'rates_unavailable:input_schema_unavailable',
        providerSyncStatus: 'failed',
      },
      where: UNAPPROVED,
    });
  });

  it('writes nothing when the platform key is refused', async () => {
    const { service, updateMany, upsert } = createSync(async () => {
      throw new HiggsfieldEstimateCredentialsError();
    });

    await expect(service.sync(TARGET, NOW)).rejects.toBeInstanceOf(
      HiggsfieldEstimateCredentialsError,
    );
    expect(upsert).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });
});
