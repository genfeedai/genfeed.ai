import { readWorkflowFalCompletionEvidence } from '@api/collections/credits/services/workflow-fal-completion-evidence.util';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { workflowFundingFixture } from '@api/helpers/utils/credits/workflow-generation-funding.fixture';
import {
  quoteModelBillableCompletion,
  quoteModelBillablePricing,
} from '@genfeedai/pricing';
import type { Prisma } from '@genfeedai/prisma';
import { describe, expect, it, vi } from 'vitest';

function fixture() {
  const identity = {
    id: 'continuation',
    ingredientId: 'output',
    organizationId: 'org',
    executionId: 'execution',
  };
  const proof = {
    externalId: 'https://fal.example/actual.mp4',
    providerResult: {
      acceptedFalOutput: {
        externalId: 'https://fal.example/actual.mp4',
        completionQuantities: { width: 864, height: 496, duration: 6 },
      },
    },
  };
  const artifact = {
    s3Key: 'org/output/actual.mp4',
    metadata: {
      width: 864,
      height: 496,
      duration: 6,
      fps: 24,
      isDeleted: false,
    },
  };
  const tx = {
    workflowNodeContinuation: { findFirst: vi.fn().mockResolvedValue(proof) },
    ingredient: { findFirst: vi.fn().mockResolvedValue(artifact) },
  };
  const allocation = structuredClone(
    workflowFundingFixture().manifest.allocations[0],
  );
  allocation.dispatch.quantities = {
    requests: 1,
    outputs: 1,
    width: 1280,
    height: 720,
    duration: 8,
    framesPerSecond: 24,
    inputDuration: 3,
    referenceEvidenceHash: 'a'.repeat(64),
    selectors: { task: 'extension' },
  };
  return {
    identity,
    proof,
    artifact,
    allocation,
    tx: tx as unknown as Prisma.TransactionClient,
    mocks: tx,
  };
}
describe('durable Fal workflow completion evidence', () => {
  it('uses observed output and admitted input references, never the requested output ceiling', async () => {
    const f = fixture();
    const result = await readWorkflowFalCompletionEvidence(
      f.tx,
      f.identity,
      f.allocation,
    );
    expect(result.assetKey).toBe(f.artifact.s3Key);
    expect(result.completion).toMatchObject({
      width: 864,
      height: 496,
      duration: 6,
      framesPerSecond: 24,
      inputDuration: 3,
      referenceEvidenceHash: 'a'.repeat(64),
    });
    expect(f.mocks.ingredient.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org',
          isDeleted: false,
          id: 'output',
        }),
      }),
    );
  });
  it.each([
    'missing-provider',
    'conflicting-output',
    'above-ceiling',
    'missing-storage',
    'wrong-identity',
    'missing-fps',
  ])('retains funding for %s', async (kind) => {
    const f = fixture();
    if (kind === 'missing-provider')
      f.proof.providerResult.acceptedFalOutput.completionQuantities.duration = 0;
    if (kind === 'conflicting-output') f.artifact.metadata.width = 1000;
    if (kind === 'above-ceiling') f.allocation.dispatch.quantities.duration = 5;
    if (kind === 'missing-storage') f.artifact.s3Key = '';
    if (kind === 'wrong-identity')
      f.proof.externalId = 'https://fal.example/different.mp4';
    if (kind === 'missing-fps') f.artifact.metadata.fps = 0;
    await expect(
      readWorkflowFalCompletionEvidence(f.tx, f.identity, f.allocation),
    ).rejects.toThrow();
  });
  it('settles a URL-only provider response using durable server measurements', async () => {
    const f = fixture();
    f.mocks.workflowNodeContinuation.findFirst.mockResolvedValue({
      externalId: f.proof.externalId,
      providerResult: {
        acceptedFalOutput: { externalId: f.proof.externalId },
        measuredFalOutput: {
          externalId: f.proof.externalId,
          measurement: {
            width: 864,
            height: 496,
            duration: 6,
            framesPerSecond: 24,
            assetHash: 'b'.repeat(64),
            sizeBytes: 1000,
            assetKey: f.artifact.s3Key,
          },
        },
      },
    });
    await expect(
      readWorkflowFalCompletionEvidence(f.tx, f.identity, f.allocation),
    ).resolves.toMatchObject({
      completion: { duration: 6, width: 864, height: 496 },
    });
  });
  it.each([
    'wrong-url',
    'conflicting-provider',
    'conflicting-fps',
    'missing-hash',
  ])('refuses invalid measured completion: %s', async (kind) => {
    const f = fixture();
    const measured = {
      externalId: f.proof.externalId,
      measurement: {
        width: 864,
        height: 496,
        duration: 6,
        framesPerSecond: 24,
        assetHash: 'b'.repeat(64),
        sizeBytes: 1000,
        assetKey: f.artifact.s3Key,
      },
    };
    if (kind === 'wrong-url') measured.externalId = 'different-url';
    if (kind === 'conflicting-provider') measured.measurement.duration = 5;
    if (kind === 'conflicting-fps') measured.measurement.framesPerSecond = 30;
    if (kind === 'missing-hash') measured.measurement.assetHash = '';
    f.mocks.workflowNodeContinuation.findFirst.mockResolvedValue({
      ...f.proof,
      providerResult: {
        ...f.proof.providerResult,
        measuredFalOutput: measured,
      },
    });
    await expect(
      readWorkflowFalCompletionEvidence(f.tx, f.identity, f.allocation),
    ).rejects.toThrow();
  });

  function reportedRender(reported: {
    width: number;
    height: number;
    duration: number;
  }) {
    const f = measuredRender(6, 6.08);
    f.mocks.workflowNodeContinuation.findFirst.mockResolvedValue({
      externalId: f.proof.externalId,
      providerResult: {
        acceptedFalOutput: {
          externalId: f.proof.externalId,
          completionQuantities: reported,
        },
        measuredFalOutput: {
          externalId: f.proof.externalId,
          measurement: {
            width: 864,
            height: 496,
            duration: 6.08,
            framesPerSecond: 24,
            assetHash: 'b'.repeat(64),
            sizeBytes: 1000,
            assetKey: f.artifact.s3Key,
          },
        },
      },
    });
    return readWorkflowFalCompletionEvidence(f.tx, f.identity, f.allocation);
  }
  it.each([6, 6.041667])(
    'settles a file measuring 6.08 s at 6 s when fal reports %s s',
    async (duration) => {
      const { completion } = await reportedRender({
        width: 864,
        height: 496,
        duration,
      });
      expect(completion.duration).toBe(6);
    },
  );
  it.each([
    { width: 864, height: 496, duration: 5.9 },
    { width: 865, height: 496, duration: 6 },
    { width: 864, height: 497, duration: 6 },
  ])('retains funding when fal reports %o', async (reported) => {
    await expect(reportedRender(reported)).rejects.toThrow(
      'lacks matching provider and persisted output evidence',
    );
  });

  function measuredRender(requested: number, measured: number) {
    const f = fixture();
    f.artifact.metadata.duration = measured;
    f.allocation.dispatch.quantities.duration = requested;
    f.mocks.workflowNodeContinuation.findFirst.mockResolvedValue({
      externalId: f.proof.externalId,
      providerResult: {
        acceptedFalOutput: { externalId: f.proof.externalId },
        measuredFalOutput: {
          externalId: f.proof.externalId,
          measurement: {
            width: 864,
            height: 496,
            duration: measured,
            framesPerSecond: 24,
            assetHash: 'b'.repeat(64),
            sizeBytes: 1000,
            assetKey: f.artifact.s3Key,
          },
        },
      },
    });
    return f;
  }
  it('settles a 30 s render that measures 30.08 s at its reserved price', async () => {
    const f = measuredRender(30, 30.08);
    const { completion } = await readWorkflowFalCompletionEvidence(
      f.tx,
      f.identity,
      f.allocation,
    );
    expect(completion.duration).toBe(30);

    const modelKey = 'test/video';
    const profile = billableProfile({
      key: modelKey,
      provider: 'fal',
      cost: 1,
    });
    const quote = quoteModelBillablePricing(
      {
        ...profile,
        pricingType: 'per-second',
        costPerUnit: 2,
      },
      { modelKey, provider: 'fal', requests: 1, outputs: 1, duration: 30 },
      1,
      '2026-12-19T00:00:00.000Z',
    );
    if (quote.status !== 'priced') throw new Error(quote.reason);
    const settle = (duration: number | undefined) =>
      quoteModelBillableCompletion(quote.snapshot, {
        completedOutputs: 1,
        successfulRequests: 1,
        duration,
      });
    expect(settle(30.08).status).toBe('unresolved');
    expect(settle(completion.duration)).toMatchObject({
      status: 'priced',
      credits: quote.snapshot.credits,
    });
  });
  it.each([30.2, 31])(
    'retains funding for a 30 s request that measures %s s',
    async (measured) => {
      const f = measuredRender(30, measured);
      await expect(
        readWorkflowFalCompletionEvidence(f.tx, f.identity, f.allocation),
      ).rejects.toThrow();
    },
  );
});
