import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowMediaBillingPlanService } from '@api/collections/workflows/services/workflow-media-billing-plan.service';
import { WorkflowMediaCredentialRouteService } from '@api/collections/workflows/services/workflow-media-credential-route.service';
import { WorkflowMediaProviderPlanService } from '@api/collections/workflows/services/workflow-media-provider-plan.service';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import { workflowFundingFixture } from '@api/helpers/utils/credits/workflow-generation-funding.fixture';
import type { ByokService } from '@api/services/byok/byok.service';
import { personasServiceStub } from '@api/shared/testing/personas-service.stub';
import {
  findReviewedRateSheetEntry,
  hashReviewedRateSheetEntry,
} from '@genfeedai/pricing';
import { createExecutableActionNode } from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@api/collections/models/services/models.service', () => ({
  ModelsService: class {},
}));
vi.mock(
  '@api/collections/workflows/services/workflow-engine-executor-helper.service',
  () => ({ WorkflowEngineExecutorHelperService: class {} }),
);
vi.mock('@api/services/byok/byok.service', () => ({ ByokService: class {} }));
vi.mock('@api/services/integrations/fal/services/fal.service', () => ({
  FalService: class {},
}));
vi.mock('@libs/logger/logger.service', () => ({ LoggerService: class {} }));

const context = {
  executionId: 'execution-1',
  organizationId: 'org-1',
  runId: 'run-1',
  userId: 'user-1',
  workflowId: 'workflow-1',
  workflowVersionId: 'version-1',
};

/** A model whose only approved contract is the one the rate sheet wrote. */
function fixture(endpoint: string, parameters: Record<string, unknown>) {
  const model = `fal/${endpoint}`;
  const entry = findReviewedRateSheetEntry('fal', endpoint);
  if (!entry) throw new Error(`No reviewed rates for ${endpoint}`);
  const version = hashReviewedRateSheetEntry(entry);
  const prisma = asPrismaService({
    model: {
      findFirst: vi.fn().mockResolvedValue({
        endpoint,
        id: 'model-1',
        isActive: true,
        isDeleted: false,
        isFree: false,
        key: model,
        provider: 'fal',
        providerContracts: [
          {
            endpoint,
            inputSchema: { properties: {}, type: 'object' },
            mappingStatus: 'supported',
            modelId: 'model-1',
            openapi: {},
            outputSchema: {
              properties: {
                video: {
                  properties: { url: { format: 'uri', type: 'string' } },
                  required: ['url'],
                  type: 'object',
                },
              },
              required: ['video'],
              type: 'object',
            },
            pricing: {
              currency: 'USD',
              rates: entry.rates,
              source: 'provider-model-page',
              sourceUrl: entry.sourceUrl,
              verifiedAt: entry.verifiedAt,
              ...(entry.variantRules
                ? { variantRules: entry.variantRules }
                : {}),
            },
            provider: 'fal',
            reviewStatus: 'approved',
            schemaFamily: 'video-text-v1',
            version,
          },
        ],
        reviewedProviderContractVersion: version,
      }),
    },
  });
  const preparation = new WorkflowMediaProviderPlanService(
    {
      resolveMediaAssetId: async (id: string) => id,
      extractIngredientId: () => undefined,
      hasOrganizationAsset: vi.fn().mockResolvedValue(true),
      requireBrandId: String,
    } as unknown as WorkflowEngineExecutorHelperService,
    createMockLogger(),
    personasServiceStub(),
    undefined,
    undefined,
    undefined,
    undefined,
    prisma,
  );
  const service = new WorkflowMediaBillingPlanService(
    preparation,
    new WorkflowMediaCredentialRouteService({
      lookupApiKeyWithIdentity: vi.fn().mockResolvedValue(undefined),
    } as unknown as ByokService),
    prisma,
    new ModelCreditQuoteService({
      findBillablePricingProfile: vi.fn(async () =>
        billableProfile({
          key: model,
          provider: 'fal',
          rateVersion: version,
          requiresReviewedRates: true,
          reviewedPricing: {
            currency: 'USD',
            rates: entry.rates,
            reviewStatus: 'approved',
            sourceUrl: entry.sourceUrl,
            variantRules: entry.variantRules,
            verifiedAt: entry.verifiedAt,
            version,
          },
        }),
      ),
    } as unknown as ModelsService),
  );
  const node = createExecutableActionNode({
    actionId: 'videoGen',
    id: 'shot-1',
    parameters: {
      brandId: 'brand-1',
      model,
      prompt: 'She says "All of it now."',
      ...parameters,
    },
  });
  const input = {
    context,
    executionId: context.executionId,
    inputs: new Map<string, unknown>([
      ['image', 'https://api.test/images/first-frame-1'],
    ]),
    node,
  };
  return { input, service };
}

describe('a first frame on a model the rate sheet approved', () => {
  it.each([
    [
      'heygen/heygen-video/text-to-video',
      'heygen/heygen-video/image-to-video',
      { duration: 15, height: 1344, resolution: '768P', width: 768 },
    ],
    [
      'meta/muse-video-2/text-to-video',
      'meta/muse-video-2/image-to-video',
      { duration: 8, height: 1280, resolution: '720p', width: 720 },
    ],
  ])('prices %s and dispatches it to %s', async (endpoint, target, params) => {
    const { input, service } = fixture(endpoint, params);

    const { allocation } = await service.prepareAllocation(input);

    expect(allocation.quote?.credits).toBeGreaterThan(0);
    expect(allocation.dispatch.target).toBe(
      JSON.stringify({ endpoint: target }),
    );

    const funding = workflowFundingFixture(context.executionId);
    funding.manifest.organizationId = context.organizationId;
    funding.manifest.actorUserId = context.userId;
    funding.manifest.workflowVersionId = context.workflowVersionId;
    funding.manifest.selectedNodeIds = [input.node.id];
    funding.manifest.allocations = [allocation];
    funding.manifestHash = quoteSnapshotHash(funding.manifest);
    funding.holdAmount = String(allocation.quote?.credits ?? 0);
    funding.operations = [
      { operationId: allocation.operationId, phase: 'unclaimed' },
    ];
    const { prepared } = await service.validateDispatch({
      ...input,
      funding,
      operationId: allocation.operationId,
    });
    expect(prepared.target).toEqual({ endpoint: target });
    expect(prepared.input.image_url).toBe(
      'https://api.test/images/first-frame-1',
    );
  });
});
