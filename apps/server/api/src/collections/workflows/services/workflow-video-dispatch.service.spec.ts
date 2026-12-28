import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { FalVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/fal-video-generation-provider.adapter';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import type { WorkflowVideoProviderPlan } from '@api/collections/workflows/services/workflow-media-provider-plan.interface';
import type { WorkflowNodeContinuationService } from '@api/collections/workflows/services/workflow-node-continuation.service';
import { createWorkflowVideoDispatch } from '@api/collections/workflows/services/workflow-video-dispatch.testing';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import type { FalService } from '@api/services/integrations/fal/services/fal.service';
import type { SharedService } from '@api/shared/services/shared/shared.service';
import type { ModelBillableQuoteSnapshot } from '@genfeedai/contracts/interfaces';
import { WorkflowNodeContinuationStatus } from '@genfeedai/prisma';
import type { ExecutableNode } from '@genfeedai/workflows/engine';
import { asConfigService } from '@libs/config/config.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

type Row = Record<string, unknown>;

const FAL_REF = 'fal-request:test/fal-video:job-1';
const INPUT = { duration: 5, prompt: 'A lighthouse at dusk' };

const offer = (provider: string) => ({
  endpoint: `test/${provider}-video`,
  executionModelKey: `${provider}/video`,
  offerId: `offer-${provider}`,
  provider,
  schemaFamily: null,
});

const quote = {
  modelKey: 'fal/video',
  provider: 'fal',
  providerCostUsd: 0.5,
  quantities: { duration: 5, outputs: 1, requests: 1 },
  rateVersion: 'fal-v1',
  routedDispatch: {
    ...offer('fal'),
    fallback: {
      ...offer('replicate'),
      providerCostUsd: 0.8,
      rateVersion: 'replicate-v1',
    },
  },
} as unknown as ModelBillableQuoteSnapshot;

const prepared = {
  actionId: 'videoGen',
  input: INPUT,
  model: 'fal/video',
  output: { brandId: 'brand-1', generationPrompt: INPUT.prompt },
  preparedFalDispatch: { endpoint: 'test/fal-video', input: INPUT },
  provider: 'fal',
} as unknown as WorkflowVideoProviderPlan;

/**
 * One video step over in-memory rows. The route, both supplier adapters and
 * the output helper are real; only the suppliers and the stores are stand-ins.
 */
function createWorld(
  options: {
    falError?: Error;
    replicateError?: Error;
    replicateInputs?: string[];
  } = {},
) {
  const continuation: Row = {};
  const cost: Row = {
    pricingSnapshot: { billingDisposition: 'pending_charge', isByok: null },
  };
  const metadata: Row = {};
  const submitted: Row[] = [];
  const polled: Row[] = [];
  const transaction = {
    mediaVendorCost: {
      findFirst: async () => ({ id: 'cost-1', ...cost }),
      updateMany: async ({ data }: { data: Row }) => {
        Object.assign(cost, data);
        return { count: 1 };
      },
    },
    workflowNodeContinuation: {
      updateMany: async ({ data, where }: { data: Row; where: Row }) => {
        if (
          where.id !== continuation.id ||
          where.organizationId !== continuation.organizationId ||
          where.status !== continuation.status ||
          continuation.externalId
        )
          return { count: 0 };
        Object.assign(continuation, data);
        return { count: 1 };
      },
    },
  };
  const prisma = asPrismaService({
    $transaction: async (run: (tx: typeof transaction) => unknown) =>
      run(transaction),
    modelProviderOffer: {
      findFirst: async ({ where }: { where: { id: string } }) => {
        const provider = where.id.replace('offer-', '');
        const inputs = options.replicateInputs ?? ['duration', 'prompt'];
        return {
          executionModel: {
            endpoint: `test/${provider}-video`,
            provider,
            providerInputSchema: {
              additionalProperties: false,
              properties: Object.fromEntries(inputs.map((key) => [key, {}])),
              type: 'object',
            },
            reviewedProviderContractVersion: `${provider}-v1`,
          },
          model: { pinnedProvider: null },
        };
      },
    },
    providerRoutingSetting: { findUnique: async () => null },
  });
  const helper = new WorkflowEngineExecutorHelperService(
    asConfigService({ ingredientsEndpoint: 'https://api.test' }),
    {
      createMediaDocumentsInternal: async () => ({
        ingredientData: { id: 'output-1' },
        metadataData: { id: 'metadata-1' },
      }),
    } as unknown as SharedService,
    {
      patch: async (_id: string, data: Row) => Object.assign(metadata, data),
    } as unknown as MetadataService,
    {} as IngredientsService,
    {
      createBeforeProviderSubmission: async (input: Row) => {
        Object.assign(continuation, input, {
          id: 'continuation-1',
          status: WorkflowNodeContinuationStatus.PENDING_SUBMISSION,
        });
        return { continuationId: 'continuation-1' };
      },
      failProviderSubmission: async () => {
        continuation.status = WorkflowNodeContinuationStatus.FAILED;
      },
      markProviderSubmitted: async ({ externalId }: { externalId: string }) => {
        Object.assign(continuation, {
          externalId,
          status: WorkflowNodeContinuationStatus.WAITING_PROVIDER,
        });
      },
    } as unknown as WorkflowNodeContinuationService,
  );
  const dispatch = createWorkflowVideoDispatch({
    fal: new FalVideoGenerationProviderAdapter({
      submitQueuedMedia: async (
        _endpoint: string,
        input: Row,
        apiKey: string | undefined,
        onStarted?: () => unknown,
      ) => {
        await onStarted?.();
        submitted.push({ apiKey, input, provider: 'fal' });
        if (options.falError) throw options.falError;
        return FAL_REF;
      },
    } as unknown as FalService),
    helper,
    polls: {
      schedule: async (generation, target) => {
        polled.push({ ...target, externalId: generation.externalId });
      },
    },
    prisma,
    runModel: async (_model, input, apiKey, continuationId) => {
      submitted.push({ apiKey, continuationId, input, provider: 'replicate' });
      if (options.replicateError) throw options.replicateError;
      return 'prediction-1';
    },
  });
  const run = (job: { apiKey?: string; quote?: typeof quote }) =>
    dispatch.generate({
      ...job,
      context: {
        executionId: 'execution-1',
        organizationId: 'org-1',
        runId: 'run-1',
        userId: 'user-1',
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
      },
      input: INPUT,
      node: { id: 'video' } as ExecutableNode,
      prepared,
    });
  const suppliers = () => submitted.map(({ provider }) => provider);
  return { continuation, cost, metadata, polled, run, submitted, suppliers };
}

const outOfCredit = () => new FalOutOfCreditError({ isCustomerKey: false });

describe('workflow video steps on the shared provider route', () => {
  it('waits for a video fal accepted instead of failing the step', async () => {
    const world = createWorld();

    await expect(world.run({ quote })).resolves.toMatchObject({
      ingredientId: 'output-1',
      provider: 'fal',
    });

    expect(world.suppliers()).toEqual(['fal']);
    expect(world.continuation).toMatchObject({
      externalId: FAL_REF,
      provider: 'fal',
      status: WorkflowNodeContinuationStatus.WAITING_PROVIDER,
    });
    expect(world.polled).toEqual([
      {
        externalId: FAL_REF,
        ingredientId: 'output-1',
        isByok: false,
        organizationId: 'org-1',
      },
    ]);
  });

  it('moves the step to the second supplier when fal has no credit', async () => {
    const world = createWorld({ falError: outOfCredit() });

    await expect(world.run({ quote })).resolves.toMatchObject({
      provider: 'replicate',
    });

    expect(world.suppliers()).toEqual(['fal', 'replicate']);
    expect(world.submitted[1]).toMatchObject({
      apiKey: undefined,
      continuationId: 'continuation-1',
      input: INPUT,
    });
    expect(world.continuation).toMatchObject({
      externalId: 'prediction-1',
      provider: 'replicate',
      status: WorkflowNodeContinuationStatus.WAITING_PROVIDER,
    });
    expect(world.metadata).toMatchObject({ externalProvider: 'replicate' });
    expect(world.cost).toMatchObject({
      pricingSnapshot: {
        billingDisposition: 'pending_charge',
        isByok: false,
        pricingType: 'flat',
        providerCostUsd: 0.8,
      },
      provider: 'replicate',
    });
    // The Replicate callback and continuation sweep finish it.
    expect(world.polled).toEqual([]);
  });

  it('never submits again after an unclear answer, and keeps the hold', async () => {
    const world = createWorld({ falError: new Error('socket hang up') });

    await expect(world.run({ quote })).rejects.toThrow('socket hang up');

    expect(world.suppliers()).toEqual(['fal']);
    expect(world.continuation).toMatchObject({
      provider: 'fal',
      status: WorkflowNodeContinuationStatus.PENDING_SUBMISSION,
    });
  });

  it('keeps the hold when the second supplier gives an unclear answer', async () => {
    const world = createWorld({
      falError: outOfCredit(),
      replicateError: new Error('socket hang up'),
    });

    await expect(world.run({ quote })).rejects.toThrow('socket hang up');

    expect(world.suppliers()).toEqual(['fal', 'replicate']);
    expect(world.continuation.status).toBe(
      WorkflowNodeContinuationStatus.PENDING_SUBMISSION,
    );
  });

  it.each([
    ['without a quote', undefined],
    ['even with a routed quote', quote],
  ])(
    'never moves an own key to the platform account %s',
    async (_name, routed) => {
      const world = createWorld({ falError: outOfCredit() });

      await expect(
        world.run({ apiKey: 'own-key', quote: routed }),
      ).rejects.toBeInstanceOf(FalOutOfCreditError);

      expect(world.submitted).toEqual([
        { apiKey: 'own-key', input: INPUT, provider: 'fal' },
      ]);
      expect(world.continuation.status).toBe(
        WorkflowNodeContinuationStatus.FAILED,
      );
    },
  );

  it('releases the step when the second supplier cannot take the input', async () => {
    const world = createWorld({
      falError: outOfCredit(),
      replicateInputs: ['prompt'],
    });

    await expect(world.run({ quote })).rejects.toThrow(
      'Provider input is incompatible',
    );

    expect(world.suppliers()).toEqual(['fal']);
    expect(world.continuation.status).toBe(
      WorkflowNodeContinuationStatus.FAILED,
    );
  });
});
