import { workflowOutputProof } from '@api/collections/credits/services/workflow-output-proof.util';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import { workflowExecutionGenerationBillingSchema } from '@api/helpers/utils/credits/workflow-generation-billing.schema';
import {
  applyWorkflowOperationEvidence,
  closeWorkflowDispatch,
} from '@api/helpers/utils/credits/workflow-generation-evidence.util';
import { workflowFundingFixture } from '@api/helpers/utils/credits/workflow-generation-funding.fixture';
import { calculateWorkflowGenerationSettlement } from '@api/helpers/utils/credits/workflow-generation-settlement.util';
import type { Prisma } from '@genfeedai/prisma';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const OBSERVED_AT = '2026-12-28T00:00:00.000Z';

/** A run whose video was prepared for Replicate and priced on fal's cheaper offer. */
function routedFunding(actionId = 'videoGen') {
  const plan = workflowFundingFixture();
  const allocation = plan.manifest.allocations.find(
    (item) => item.actionId === actionId,
  );
  if (!allocation?.quote) throw new Error('The fixture has no quoted step');
  const offer = (provider: string) => ({
    endpoint: `test/${provider}`,
    executionModelKey: `${provider}/video`,
    offerId: `offer-${provider}`,
    provider,
    schemaFamily: null,
  });
  allocation.quote = {
    ...allocation.quote,
    pricingProfile: { ...allocation.quote.pricingProfile, provider: 'fal' },
    provider: 'fal',
    routedDispatch: {
      ...offer('fal'),
      fallback: {
        ...offer('replicate'),
        providerCostUsd: 0.8,
        rateVersion: null,
      },
    },
  };
  plan.manifestHash = quoteSnapshotHash(plan.manifest);
  plan.operations = plan.operations.map((item) =>
    item.operationId === allocation.operationId
      ? {
          intentId: allocation.operationId,
          observedAt: OBSERVED_AT,
          operationId: allocation.operationId,
          phase: 'submission-intent',
        }
      : item,
  );
  return { allocation, plan };
}

describe('credits of a video step that changed supplier', () => {
  it('funds a video on a cheaper supplier, and still refuses it for an image', () => {
    expect(
      workflowExecutionGenerationBillingSchema.safeParse(routedFunding().plan)
        .success,
    ).toBe(true);
    expect(
      workflowExecutionGenerationBillingSchema.safeParse(
        routedFunding('imageGen').plan,
      ).success,
    ).toBe(false);
  });

  it('charges the quoted price once when the second supplier delivers', async () => {
    const { allocation, plan } = routedFunding();
    const { operationId } = allocation;
    const proof = await workflowOutputProof(
      {} as Prisma.TransactionClient,
      {
        executionId: plan.manifest.executionId,
        ingredientId: 'output-1',
        organizationId: plan.manifest.organizationId,
        provider: 'replicate',
      },
      allocation,
      'prediction-1',
    );
    const completed = {
      ...proof,
      intentId: operationId,
      observedAt: OBSERVED_AT,
      operationId,
      phase: 'completed' as const,
      proofId: 'output-1',
      providerJobId: 'prediction-1',
    };
    const once = applyWorkflowOperationEvidence(plan, completed);
    const twice = applyWorkflowOperationEvidence(once, completed);

    expect(
      calculateWorkflowGenerationSettlement(closeWorkflowDispatch(twice))
        ?.actualAmount,
    ).toBe(5);
  });

  it('settles a video fal delivered in place of the quoted supplier without a fal measurement', async () => {
    const { allocation, plan } = routedFunding();
    const routed = allocation.quote?.routedDispatch;
    if (!allocation.quote || !routed?.fallback)
      throw new Error('The fixture has no fallback');
    const { fallback, ...primary } = routed;
    allocation.quote = {
      ...allocation.quote,
      routedDispatch: {
        ...primary,
        fallback: { ...fallback, provider: 'fal' },
        provider: 'replicate',
      },
    };

    await expect(
      workflowOutputProof(
        {} as Prisma.TransactionClient,
        {
          executionId: plan.manifest.executionId,
          ingredientId: 'output-1',
          organizationId: plan.manifest.organizationId,
          provider: 'fal',
        },
        allocation,
        'fal-request:test/video:job-1',
      ),
    ).resolves.toMatchObject({
      completion: { ...allocation.dispatch.quantities, completedOutputs: 1 },
    });
  });

  it.each([
    ['fal', true],
    ['replicate', true],
    ['heygen', false],
  ])('accepts a refusal reported by %s: %s', (provider, isAccepted) => {
    const { allocation, plan } = routedFunding();
    const report = () =>
      applyWorkflowOperationEvidence(plan, {
        intentId: allocation.operationId,
        kind: 'submission-rejected',
        observedAt: OBSERVED_AT,
        operationId: allocation.operationId,
        phase: 'failed',
        proofId: 'output-1',
        provider,
      });
    if (!isAccepted) {
      expect(report).toThrow();
      return;
    }
    expect(
      calculateWorkflowGenerationSettlement(closeWorkflowDispatch(report()))
        ?.actualAmount,
    ).toBe(0);
  });
});
