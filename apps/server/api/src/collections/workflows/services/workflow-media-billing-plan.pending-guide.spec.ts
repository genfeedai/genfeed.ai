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
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { personasServiceStub } from '@api/shared/testing/personas-service.stub';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { WorkflowGenerationNodeAllocation } from '@genfeedai/contracts/interfaces/billing';
import { createExecutableActionNode } from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { hashProviderContract } from '@libs/utils/provider-contract.util';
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

const MODEL = MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_0_MINI;
const ENDPOINT = MODEL.slice('fal/'.length);
const context = {
  executionId: 'execution-1',
  organizationId: 'org-1',
  runId: 'run-1',
  userId: 'user-1',
  workflowId: 'workflow-1',
  workflowVersionId: 'version-1',
};

const node = createExecutableActionNode({
  actionId: 'videoGen',
  id: 'final-video',
  parameters: {
    brandId: 'brand-1',
    duration: 10,
    height: 1280,
    model: MODEL,
    prompt: 'Follow the camera of @Video1 around @Image1.',
    resolution: '720p',
    width: 720,
  },
});
const args = (inputs: Record<string, unknown> = {}) => ({
  context,
  executionId: context.executionId,
  inputs: new Map<string, unknown>(
    Object.entries({ image: 'https://api.test/images/cast-1', ...inputs }),
  ),
  node,
});
/** The run is funded before its guide exists. */
const beforeGuide = (pendingGuideSeconds = 10) => ({
  ...args(),
  pendingGuideSeconds,
});
/** The reviewer approved the guide. */
const withGuide = () =>
  args({ videoReference: 'https://api.test/videos/guide-1' });

function reviewedModel() {
  const strings = { items: { type: 'string' }, type: 'array' };
  const raw = {
    endpoint: ENDPOINT,
    inputSchema: {
      properties: {
        aspect_ratio: { enum: ['auto', '16:9', '9:16'], type: 'string' },
        duration: { enum: ['auto', '8', '10'], type: 'string' },
        generate_audio: { default: true, type: 'boolean' },
        image_urls: strings,
        prompt: { type: 'string' },
        resolution: { enum: ['480p', '720p'], type: 'string' },
        video_urls: strings,
      },
      required: ['prompt'],
      type: 'object',
    },
    openapi: null,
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
    pricing: null,
    schemaFamily: 'video-reference-v1',
  };
  const version = hashProviderContract(raw);
  return {
    endpoint: ENDPOINT,
    id: 'model-1',
    isActive: true,
    isDeleted: false,
    key: MODEL,
    provider: 'fal',
    providerContracts: [
      {
        ...raw,
        mappingStatus: 'supported',
        modelId: 'model-1',
        provider: 'fal',
        reviewStatus: 'approved',
        version,
      },
    ],
    reviewedProviderContractVersion: version,
  };
}

function fixture({ byok = false } = {}) {
  const guide = { hash: 'a'.repeat(64), seconds: 10 };
  const prisma = asPrismaService({
    ingredient: {
      findFirst: vi.fn().mockResolvedValue({ s3Key: 'videos/guide-1.mp4' }),
    },
    model: { findFirst: vi.fn().mockResolvedValue(reviewedModel()) },
  });
  const url = vi.fn().mockResolvedValue('https://stored.test/guide.mp4');
  const preparation = new WorkflowMediaProviderPlanService(
    {
      buildMediaIngredientUrl: (id: string) => `https://api.test/images/${id}`,
      requireMediaAsset: async () => {
        throw new Error('Media asset is unavailable');
      },
      buildStoredVideoUrl: async (id: string) =>
        `https://api.test/videos/${id}`,
      resolveMediaAssetId: async (id: string) => id,
      extractIngredientId: (value: unknown) =>
        typeof value === 'string'
          ? value.match(/\/(?:videos|images)\/([^/?#]+)/)?.[1]
          : undefined,
      hasOrganizationAsset: vi.fn().mockResolvedValue(true),
      requireBrandId: String,
    } as unknown as WorkflowEngineExecutorHelperService,
    createMockLogger(),
    personasServiceStub(),
    undefined,
    {
      fingerprintMedia: vi.fn(async () => ({
        assetHash: guide.hash,
        sizeBytes: 1000,
      })),
      getPresignedDownloadUrl: url,
      getPresignedDownloadUrlForObjectKey: url,
      probeMediaFromUrl: vi.fn(async () => ({
        durationSeconds: guide.seconds,
        frameRate: 24,
        height: 1280,
        sizeBytes: 1000,
        width: 720,
      })),
    } as unknown as FilesClientService,
    undefined,
    undefined,
    prisma,
  );
  const rates = [false, true].flatMap((has_video_input) =>
    (
      [
        ['output', 'video-token'],
        ['reference-video', 'input-video-token'],
      ] as const
    ).map(([component, unit]) => ({
      component,
      isPerOutput: true,
      unit,
      unitPriceUsd: has_video_input ? 4.2e-6 : 7e-6,
      when: { framesPerSecond: 24, has_video_input, resolution: '720p' },
    })),
  );
  const quotes = new ModelCreditQuoteService({
    findBillablePricingProfile: vi.fn(async () =>
      billableProfile({
        key: MODEL,
        provider: 'fal',
        rateVersion: 'v1',
        requiresReviewedRates: true,
        reviewedPricing: {
          currency: 'USD',
          rates,
          reviewStatus: 'approved',
          sourceUrl: `https://fal.ai/models/${ENDPOINT}`,
          variantRules: [
            {
              criterionTitle: 'Video references',
              derive: {
                field: 'video_urls',
                fieldType: 'array',
                kind: 'presence',
                whenAbsent: false,
                whenPresent: true,
              },
              selectorKey: 'has_video_input',
            },
          ],
          verifiedAt: '2026-12-23T00:00:00.000Z',
          version: 'v1',
        },
      }),
    ),
  } as unknown as ModelsService);
  const service = new WorkflowMediaBillingPlanService(
    preparation,
    new WorkflowMediaCredentialRouteService({
      lookupApiKeyWithIdentity: vi
        .fn()
        .mockResolvedValue(
          byok ? { apiKey: 'byok-secret', credentialId: 'key-1' } : undefined,
        ),
    } as unknown as ByokService),
    prisma,
    quotes,
  );
  const dispatch = (allocation: WorkflowGenerationNodeAllocation) => {
    const funding = workflowFundingFixture(context.executionId);
    funding.manifest.organizationId = context.organizationId;
    funding.manifest.actorUserId = context.userId;
    funding.manifest.workflowVersionId = context.workflowVersionId;
    funding.manifest.selectedNodeIds = [node.id];
    funding.manifest.allocations = [allocation];
    funding.manifestHash = quoteSnapshotHash(funding.manifest);
    funding.holdAmount = String(allocation.quote?.credits ?? 0);
    funding.operations = [
      { operationId: allocation.operationId, phase: 'unclaimed' },
    ];
    return service.validateDispatch({
      ...withGuide(),
      context,
      funding,
      operationId: allocation.operationId,
    });
  };
  return { dispatch, guide, service };
}

describe('a guide video drawn by an earlier step of the same run', () => {
  it('costs the same before it is drawn, then films the real one', async () => {
    const f = fixture();
    const pending = await f.service.prepareAllocation(beforeGuide());
    const ready = await f.service.prepareAllocation(withGuide());

    expect(pending.allocation.quote?.credits).toBeGreaterThan(0);
    expect(pending.allocation.quote?.credits).toBe(
      ready.allocation.quote?.credits,
    );
    const { prepared } = await f.dispatch(pending.allocation);
    expect(prepared.input).toEqual(ready.prepared.input);
    expect(prepared.input.video_urls).toEqual([
      'https://stored.test/guide.mp4',
    ]);
  });

  it('ignores a clip set on the step, which the guide replaces', async () => {
    const f = fixture();
    const { allocation } = await f.service.prepareAllocation({
      ...beforeGuide(),
      node: {
        ...node,
        config: {
          ...node.config,
          parameters: {
            ...(node.config.parameters as Record<string, unknown>),
            videoReference: 'https://api.test/videos/other-1',
          },
        },
      },
    });

    await expect(f.dispatch(allocation)).resolves.toBeDefined();
  });

  it('refuses a guide of another length than the one paid for', async () => {
    const f = fixture();
    const { allocation } = await f.service.prepareAllocation(beforeGuide());
    f.guide.seconds = 12;

    await expect(f.dispatch(allocation)).rejects.toMatchObject({
      response: { detail: 'Workflow final billable quantities changed' },
    });
  });

  it('still pins a clip that existed when the run was funded', async () => {
    const f = fixture();
    const { allocation } = await f.service.prepareAllocation(withGuide());
    f.guide.hash = 'b'.repeat(64);

    await expect(f.dispatch(allocation)).rejects.toMatchObject({
      response: { detail: 'Workflow final billable quantities changed' },
    });
  });

  it('is refused up front on a customer key, before the guide is drawn', async () => {
    await expect(
      fixture({ byok: true }).service.prepareAllocation(beforeGuide()),
    ).rejects.toMatchObject({
      response: { detail: expect.stringContaining('your own provider key') },
    });
  });
});
