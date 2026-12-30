import { runWithWorkflowGenerationDispatch } from '@api/collections/workflow-executions/services/workflow-generation-dispatch.context';
import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import type { ValidatedWorkflowMediaDispatch } from '@api/collections/workflows/services/workflow-media-billing-plan.service';
import { WorkflowMediaGenerationExecutorRegistrarService } from '@api/collections/workflows/services/workflow-media-generation-executor-registrar.service';
import { WorkflowMediaProviderPlanService } from '@api/collections/workflows/services/workflow-media-provider-plan.service';
import { createWorkflowVideoDispatch } from '@api/collections/workflows/services/workflow-video-dispatch.testing';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import { personasServiceStub } from '@api/shared/testing/personas-service.stub';
import { IngredientCategory } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import {
  createExecutableActionNode,
  type ExecutableNode,
  type ExecutionContext,
  type INodeExecutor,
  type NodeExecutor,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { asConfigService } from '@libs/config/config.mock';
import type { LoggerService } from '@libs/logger/logger.service';
import { describe, expect, it, vi } from 'vitest';

vi.mock(
  '@api/collections/workflows/services/workflow-engine-executor-helper.service',
  () => ({ WorkflowEngineExecutorHelperService: class {} }),
);
vi.mock('@api/services/files-microservice/client/files-client.service', () => ({
  FilesClientService: class {},
}));
vi.mock(
  '@api/services/integrations/elevenlabs/services/elevenlabs.service',
  () => ({ ElevenLabsService: class {} }),
);
vi.mock(
  '@api/services/integrations/replicate/services/replicate.service',
  () => ({ ReplicateService: class {} }),
);
vi.mock('@libs/logger/logger.service', () => ({ LoggerService: class {} }));
vi.mock('@api/services/media-localization/media-localization.service', () => ({
  MediaLocalizationService: class {},
}));
vi.mock('@api/services/byok/byok.service', () => ({ ByokService: class {} }));

const V4 = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4;
const FLASH = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH;
const V3 = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_MOTION_CONTROL;
const STORED_KEY = 'ingredients/videos/stored-file';
const context: ExecutionContext = {
  executionId: 'execution-1',
  organizationId: 'org-1',
  runId: 'run-1',
  userId: 'user-1',
  workflowId: 'workflow-1',
  workflowVersionId: 'version-1',
};

/** The real plan and executor over an in-memory object store. */
function fixture(options: { isDeliveryAuthorized: boolean }) {
  const objects = new Set([STORED_KEY]);
  const files = {
    copyInS3: async (source: string, destination: string) => {
      if (!objects.has(source)) throw new Error(`missing source ${source}`);
      objects.add(destination);
      return undefined;
    },
    fingerprintMedia: async () => ({
      assetHash: 'a'.repeat(64),
      sizeBytes: 5_000_000,
    }),
    getPresignedDownloadUrl: async (id: string, type: string) =>
      `https://storage.test/${type}/${id}?sig=1`,
    getPresignedDownloadUrlForObjectKey: async (key: string) => {
      if (!objects.has(key)) throw new Error(`missing object ${key}`);
      return `https://storage.test/${key}?sig=1`;
    },
    probeMediaFromUrl: async () => ({
      container: 'mov,mp4,m4a,3gp,3g2,mj2',
      durationSeconds: 7,
      height: 1920,
      sizeBytes: 5_000_000,
      width: 1080,
    }),
  };
  const sent: Array<Record<string, unknown>> = [];
  const helper = {
    buildMediaIngredientUrl: (id: string, category: IngredientCategory) =>
      `https://api.test/${category === IngredientCategory.VIDEO ? 'videos' : 'images'}/${id}`,
    buildVideoIngredientUrl: (id: string) => `https://api.test/videos/${id}`,
    createAndLinkProcessingOutput: async (args: {
      runProvider: (ingredientId: string, continuationId: string) => unknown;
    }) => {
      await args.runProvider('output-1', 'continuation-1');
      return { ingredientId: 'output-1', metadataId: 'metadata-1' };
    },
    buildIngredientUrl: (id: string, segment: string) =>
      `https://api.test/${segment}/${id}`,
    // The file that `video-1` stores is not named after it.
    resolveMediaAssetId: async (id: string) =>
      id === 'stored-file' ? 'video-1' : id,
    extractIngredientId: (value: unknown) =>
      typeof value === 'string'
        ? /\/(?:images|videos)\/([^/?#]+)/.exec(value)?.[1]
        : undefined,
    requireBrandId: (brandId: unknown) => String(brandId),
    requireMediaAsset: async (
      id: string,
      organizationId: string,
      categories: readonly IngredientCategory[],
    ) => {
      const category = id.startsWith('video')
        ? IngredientCategory.VIDEO
        : IngredientCategory.IMAGE;
      if (organizationId !== 'org-1' || !categories.includes(category))
        throw new Error('Media asset is unavailable');
      return {
        brandId: 'brand-1',
        category,
        id,
        ...(category === IngredientCategory.VIDEO
          ? { objectKey: STORED_KEY }
          : {}),
        storageKey: 'stored-file',
        storageType: 'videos',
      };
    },
    wrapEngineExecutor:
      (executor: INodeExecutor): NodeExecutor =>
      async (node, inputs, ctx) =>
        (await executor.execute({ context: ctx, inputs, node })).data,
  } as unknown as WorkflowEngineExecutorHelperService;
  const grant = async (_scope: unknown, ids: readonly string[]) =>
    new Map(ids.map((id) => [id, `https://cdn.test/files/${id}?grant=1`]));
  const plan = new WorkflowMediaProviderPlanService(
    helper,
    {} as LoggerService,
    personasServiceStub(),
    undefined,
    files as unknown as FilesClientService,
    asConfigService({
      apiUrl: 'https://api.test',
      isAuthorizedMediaDeliveryEnabled: options.isDeliveryAuthorized,
    }),
    {
      issueExecutionUrls: grant,
      issueServerPublish: grant,
    } as unknown as AuthorizedMediaUrlService,
  );
  /** A funded dispatch prepares the frozen node again, first run or resumed. */
  const prepared: ValidatedWorkflowMediaDispatch['prepared'][] = [];
  const admission = {
    authorize: async (
      node: ExecutableNode,
    ): Promise<ValidatedWorkflowMediaDispatch> => {
      const nodePlan = await plan.prepareNode(node, inputs, context);
      prepared.push(nodePlan);
      return {
        dispatchFingerprint: 'fingerprint-1',
        executionId: 'execution-1',
        manifestHash: 'manifest-1',
        operationId: 'operation-1',
        prepared: nodePlan,
      };
    },
  };
  let inputs: ReadonlyMap<string, unknown> = new Map();
  const run = async (input: {
    actionId: 'motionControl' | 'videoGen';
    isFunded: boolean;
    parameters: Record<string, unknown>;
    values: Record<string, unknown>;
  }) => {
    inputs = new Map(Object.entries(input.values));
    const engine = new WorkflowEngine();
    const runModel = async (_model: string, body: Record<string, unknown>) => {
      sent.push(body);
      return 'prediction-1';
    };
    new WorkflowMediaGenerationExecutorRegistrarService(
      generationKindsWithOff(),
      helper,
      { log: () => undefined } as never,
      plan,
      undefined,
      { runModel } as never,
      undefined,
      undefined,
      input.isFunded ? (admission as never) : undefined,
      createWorkflowVideoDispatch({ helper, runModel }),
    ).register(engine);
    const node = createExecutableActionNode({
      actionId: input.actionId,
      id: 'node-1',
      parameters: { brandId: 'brand-1', ...input.parameters },
    });
    const execute = async () =>
      engine.getExecutor('genfeedAction')?.(node, new Map(inputs), context);
    await (input.isFunded
      ? runWithWorkflowGenerationDispatch(
          {
            executionId: 'execution-1',
            inputs,
            operationId: 'operation-1',
            organizationId: 'org-1',
          } as never,
          execute,
        )
      : execute());
  };
  return { prepared, run, sent };
}

const NAMED_URL =
  'https://storage.test/provider-inputs/videos/video-1.mp4?sig=1';

describe.each([true, false])(
  'the video a workflow sends to Kling (authorized delivery: %s)',
  (isDeliveryAuthorized) => {
    describe.each([true, false])('funded run: %s', (isFunded) => {
      it.each([
        [V4, 'base_video'],
        [FLASH, 'base_video'],
        [V3, 'video'],
      ])(
        'motion control sends %s an .mp4-named %s, on the first run and on a resume',
        async (model, field) => {
          const f = fixture({ isDeliveryAuthorized });
          const run = () =>
            f.run({
              actionId: 'motionControl',
              isFunded,
              parameters: { model, qualityMode: 'std' },
              values: { image: 'image-1', video: 'video-1' },
            });

          await run();
          await run();

          expect(f.sent.map((body) => body[field])).toEqual([
            NAMED_URL,
            NAMED_URL,
          ]);
          // The hashed plan keeps the stable URL, so the resume still matches.
          expect(f.prepared.map((plan) => plan.input[field])).toEqual(
            isFunded
              ? [
                  'https://api.test/videos/video-1',
                  'https://api.test/videos/video-1',
                ]
              : [],
          );
        },
      );

      it.each([V4, FLASH])(
        'video generation sends %s .mp4-named reference videos',
        async (model) => {
          const f = fixture({ isDeliveryAuthorized });

          await f.run({
            actionId: 'videoGen',
            isFunded,
            parameters: { duration: 5, model, prompt: 'walk' },
            values: { videoReference: 'video-1' },
          });

          expect(f.sent[0]?.reference_videos).toEqual([NAMED_URL]);
        },
      );
    });
  },
);
