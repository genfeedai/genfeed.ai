import { workflowOutputProof } from '@api/collections/credits/services/workflow-output-proof.util';
import {
  approvalGenerationConstraint,
  approvalGenerationQuote,
} from '@api/collections/mcp-approvals/schemas/mcp-approval-pricing.schema';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import { workflowGenerationOperationEvidenceSchema } from '@api/helpers/utils/credits/workflow-generation-billing.schema';
import { workflowFundingFixture } from '@api/helpers/utils/credits/workflow-generation-funding.fixture';
import { calculateWorkflowGenerationSettlement } from '@api/helpers/utils/credits/workflow-generation-settlement.util';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import {
  predictionEvidence,
  predictionReceipt,
  replicateUsageBounds,
  reportedUnits,
  withPredictionReceipt,
  workflowPredictionUnits,
} from '@api/helpers/utils/credits/replicate-usage.util';
import { settleReportedUsage } from '@api/helpers/utils/credits/usage-settlement.util';
import { quoteModelBillablePricing } from '@genfeedai/pricing';

const video = 'bytedance/seedance-2.5';
const images = [
  'google/nano-banana-2.1',
  'google/nano-banana-3',
  'google/nano-banana-2-lite',
  'openai/gpt-image-2.5-flare',
  'openai/gpt-image-2.5-sunburst',
];
const metrics = {
  model_variant: 'non_video_in',
  resolution_target: '720p',
  video_output_duration_seconds: 3,
};
const prediction = { model: video, id: 'result', status: 'succeeded', metrics };
function quote(key = video, outputs = 1) {
  const seconds = key === video;
  const when: Record<string, string> = seconds
    ? { resolution: '720p', model_variant: 'non_video_in' }
    : key.startsWith('openai')
      ? { model_variant: 'high' }
      : key.endsWith('lite')
        ? {}
        : { resolution: '1K' };
  const result = quoteModelBillablePricing(
    billableProfile({
      key,
      rateVersion: 'reviewed',
      reviewedPricing: {
        currency: 'USD',
        reviewStatus: 'approved',
        sourceUrl: `https://replicate.com/${key}`,
        verifiedAt: '2026-12-01T00:00:00.000Z',
        version: 'reviewed',
        rates: [
          {
            component: 'output',
            unit: seconds ? 'second' : 'output',
            unitPriceUsd: seconds ? 0.2312 : 0.034,
            when,
            ...(seconds ? { isPerOutput: true } : {}),
          },
        ],
      },
    }),
    {
      modelKey: key,
      provider: 'replicate',
      outputs,
      requests: seconds ? outputs : 1,
      selectors: when,
      ...(seconds ? { duration: 5 } : {}),
    },
    1.5,
    '2026-12-26T00:00:00.000Z',
  );
  if (result.status !== 'priced') throw new Error(result.reason);
  return result.snapshot;
}
const delivered = { completedOutputs: 1, successfulRequests: 1 };
describe('receipt settlement', () => {
  it('reserves the existing quote, refunds unused seconds and absorbs overages without top-ups', () => {
    const held = quote();
    expect(replicateUsageBounds(held)).toEqual({
      estimatedCredits: held.credits,
      maximumCredits: held.credits,
    });
    const short = settleReportedUsage(held, delivered, [3]);
    expect(short).toMatchObject({
      status: 'priced',
      billableProviderCostUsd: 0.6936,
      credits: 105,
    });
    expect(settleReportedUsage(held, delivered, [8])).toMatchObject({
      status: 'priced',
      credits: held.credits,
      billableProviderCostUsd: 1.8496,
      absorbedCredits: 104,
    });
  });
  it.each([undefined, 0, -1, Number.NaN, Infinity])(
    'uses the original estimate for invalid usage %s',
    (units) => {
      const held = quote();
      expect(settleReportedUsage(held, delivered, [units])).toMatchObject({
        credits: held.credits,
      });
    },
  );
  it('adds fractional seconds exactly before rounding the charge', () => {
    const held = quote(video, 2);
    expect(
      settleReportedUsage(
        held,
        { completedOutputs: 2, successfulRequests: 2 },
        [0.1, 0.2],
      ),
    ).toMatchObject({ credits: 11, billableProviderCostUsd: 0.06936 });
  });
  it('uses the estimate only for missing receipts and excludes undelivered artifacts', () => {
    const held = quote(video, 3);
    expect(
      settleReportedUsage(
        held,
        { completedOutputs: 2, successfulRequests: 2 },
        [3, undefined],
      ),
    ).toMatchObject({ credits: 278, billableProviderCostUsd: 1.8496 });
    expect(
      settleReportedUsage(
        held,
        { completedOutputs: 0, successfulRequests: 0 },
        [],
      ),
    ).toMatchObject({ credits: 0 });
  });
  it('binds trusted metrics to one funded job, model, resolution and variant', async () => {
    const held = quote();
    const receipt = predictionReceipt(prediction);
    expect(receipt?.units).toBe(3);
    await withPredictionReceipt(receipt, async () => {
      expect(reportedUnits(held, 'result')).toBe(3);
      expect(reportedUnits(held, 'other')).toBeUndefined();
      expect(
        reportedUnits({ ...held, provider: 'fal' }, 'result'),
      ).toBeUndefined();
      expect(
        reportedUnits(held, 'result', { ...receipt, resolution: '4k' }),
      ).toBeUndefined();
      expect(
        reportedUnits(held, 'result', { ...receipt, variant: 'video_in' }),
      ).toBeUndefined();
      const continuation = {
        provider: 'replicate',
        providerResult: {
          externalId: 'result',
          ...predictionEvidence('result'),
        },
      };
      expect(workflowPredictionUnits(continuation, held, 'result')).toEqual({
        reportedUnits: 3,
      });
      expect(workflowPredictionUnits(continuation, held, 'other')).toEqual({});
    });
    expect(reportedUnits(held, 'result')).toBeUndefined();
  });
  it.each(images)('settles each delivered image once for %s', (key) => {
    const receipt = predictionReceipt({
      ...prediction,
      model: key,
      metrics: {
        image_output_count: 2,
        model_variant: 'high',
        resolution_target: '1K',
      },
    });
    const held = quote(key, 3);
    expect(reportedUnits(held, 'result_2', receipt)).toBeUndefined();
    const units = [0, 1].map((i) =>
      reportedUnits(held, `result_${i}`, receipt),
    );
    expect(units).toEqual([1, 1]);
    expect(
      settleReportedUsage(held, { ...delivered, completedOutputs: 2 }, units),
    ).toMatchObject({ credits: 11, billableProviderCostUsd: 0.068 });
  });
  it('does not infer charges from compute time, wrong models or failed predictions', () => {
    expect(
      predictionReceipt({ ...prediction, metrics: { predict_time: 25 } }),
    ).toBeUndefined();
    expect(
      predictionReceipt({
        ...prediction,
        model: 'black-forest-labs/flux-2-klein-4b',
      }),
    ).toBeUndefined();
    expect(
      predictionReceipt({ ...prediction, status: 'failed' }),
    ).toBeUndefined();
    expect(
      replicateUsageBounds({ ...quote(), costSource: 'legacy-credits' }),
    ).toBeUndefined();
  });
});

describe('usage consent and workflow settlement', () => {
  it('uses the same estimate, hold and limit in MCP, excluding BYOK', () => {
    const snapshot = quote();
    const { quotedAt: _quotedAt, ...profile } = snapshot;
    const pricing = {
      version: 1,
      snapshot,
      billingMode: 'credits',
      credits: snapshot.credits,
      pricingHash: quoteSnapshotHash(profile),
    };
    expect(approvalGenerationQuote(pricing)).toMatchObject({
      estimatedCredits: snapshot.credits,
      maximumCredits: snapshot.credits,
      pricingSummary: `Up to ${snapshot.credits} credits. Unused credits are returned.`,
    });
    expect(approvalGenerationConstraint(pricing)?.maximumCredits).toBe(
      snapshot.credits,
    );
    expect(
      approvalGenerationQuote({ ...pricing, billingMode: 'byok', credits: 0 }),
    ).toEqual({ isAvailable: true, credits: 0, modelKey: video });
  });
  it.each([
    [3, 105],
    [8, 174],
    [undefined, 174],
  ])(
    'settles a workflow receipt for %s seconds from immutable proof',
    async (seconds, expected) => {
      const plan = workflowFundingFixture();
      const allocation = plan.manifest.allocations[0];
      const held = quote();
      allocation.quote = held;
      allocation.dispatch.quantities = {
        ...held.quantities,
        requests: 1,
        outputs: 1,
      };
      allocation.dispatch.modelKey = held.modelKey;
      allocation.dispatch.billableFingerprint = quoteSnapshotHash({
        ...allocation.dispatch,
        billableFingerprint: undefined,
      });
      plan.holdAmount = String(held.credits + 1);
      plan.manifestHash = quoteSnapshotHash(plan.manifest);
      const artifact = await workflowOutputProof(
        {} as never,
        {
          executionId: plan.manifest.executionId,
          organizationId: plan.manifest.organizationId,
          ingredientId: 'asset',
          provider: 'replicate',
          providerResult: {
            externalId: 'result',
            predictionUsage: predictionReceipt({
              ...prediction,
              metrics: { ...metrics, video_output_duration_seconds: seconds },
            }),
          },
        },
        allocation,
        'result',
      );
      const now = new Date().toISOString();
      plan.operations[0] = workflowGenerationOperationEvidenceSchema.parse({
        ...artifact,
        operationId: allocation.operationId,
        observedAt: now,
        phase: 'completed',
        intentId: allocation.operationId,
        proofId: 'asset',
        providerJobId: 'result',
      });
      plan.operations[1] = {
        phase: 'unsubmitted',
        observedAt: now,
        reason: 'dispatch-closed',
        operationId: plan.manifest.allocations[1].operationId,
      };
      plan.dispatchClosed = true;
      const settlement = calculateWorkflowGenerationSettlement(plan);
      expect(settlement?.actualAmount).toBe(expected);
      if (seconds === 8)
        expect(settlement?.operations[0].absorbedCredits).toBe(104);
    },
  );
});
