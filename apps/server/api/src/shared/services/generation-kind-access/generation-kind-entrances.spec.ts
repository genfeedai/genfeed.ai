import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { AssetsOperationsController } from '@api/collections/assets/controllers/operations/assets-operations.controller';
import { ClipperGenerationService } from '@api/collections/clipper-projects/services/clipper-generation.service';
import { ImageReframeService } from '@api/collections/images/services/image-reframe.service';
import { ImageUpscaleService } from '@api/collections/images/services/image-upscale.service';
import { MusicGenerationService } from '@api/collections/musics/services/music-generation.service';
import { OrganizationLogoGenerationService } from '@api/collections/organizations/services/organization-logo-generation.service';
import { BatchInterpolationController } from '@api/collections/videos/controllers/batch-interpolation.controller';
import { VideosLipSyncController } from '@api/collections/videos/controllers/transformations/lip-sync/videos-lip-sync.controller';
import { VideosReframeController } from '@api/collections/videos/controllers/transformations/reframe/videos-reframe.controller';
import { AvatarVideoGenerationService } from '@api/collections/videos/services/avatar-video-generation.service';
import { VideoUpscaleService } from '@api/collections/videos/services/video-upscale.service';
import { WorkflowLipSyncExecutorRegistrarService } from '@api/collections/workflows/services/workflow-lip-sync-executor-registrar.service';
import { WorkflowMediaGenerationExecutorRegistrarService } from '@api/collections/workflows/services/workflow-media-generation-executor-registrar.service';
import { registerStoryActions } from '@api/collections/workflows/utils/story-actions';
import { ManagedInferenceService } from '@api/endpoints/v1/managed-inference/managed-inference.service';
import { AiInfluencerService } from '@api/services/ai-influencer/ai-influencer.service';
import { StepExecutorService } from '@api/services/content-orchestration/step-executor.service';
import { OpusProController } from '@api/services/integrations/opuspro/controllers/opuspro.controller';
import { ImageGenerationHandler } from '@api/services/skill-executor/handlers/image-generation.handler';
import {
  type GenerationKind,
  type GenerationKindAccessService,
  GenerationKindOffException,
} from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import {
  AssetCategory,
  AssetParent,
  IngredientCategory,
} from '@genfeedai/contracts';
import {
  type INodeExecutor,
  type NodeExecutor,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { testId } from '@helpers/testing/test-id.helper';
import { describe, expect, it } from 'vitest';

const ORG = testId('org');
const user = {
  brandId: testId('brand'),
  id: testId('user'),
  organizationId: ORG,
  userId: testId('user'),
} as AuthenticatedUser;
const request = {} as never;
const never = (value: unknown) => value as never;

/**
 * A dependency that answers anything and remembers what it was asked. Only
 * reads may happen before a refusal.
 */
function recorder(calls: string[]) {
  const row = { brandId: user.brandId, id: testId('row'), label: 'Row' };
  return new Proxy(
    {},
    {
      get: (_target, name) =>
        name === 'then'
          ? undefined
          : async () => {
              calls.push(String(name));
              return row;
            },
    },
  ) as never;
}

type Dependencies = {
  deps: never[];
  kinds: GenerationKindAccessService;
};
type AnyConstructor<T> = new (...args: never[]) => T;

const build = <T>(Service: AnyConstructor<T>, { deps, kinds }: Dependencies) =>
  new Service(never(kinds), ...deps);

/** Runs one workflow step the way the engine does. */
async function runStep(
  { calls, kinds }: { calls: string[]; kinds: GenerationKindAccessService },
  actionId: string,
  inputs: Record<string, unknown>,
  category = IngredientCategory.VIDEO,
) {
  const engine = new WorkflowEngine();
  const steps = new Map<string, NodeExecutor>();
  engine.registerExecutor = (id, step) => {
    steps.set(id, step);
  };
  const dependency = recorder(calls);
  const helper = never({
    extractIngredientId: () => undefined,
    readConfigString: () => undefined,
    requireMediaAsset: async () => ({
      brandId: user.brandId,
      category,
      id: testId('source'),
    }),
    resolveMediaOutputCategory: () => category,
    wrapEngineExecutor:
      (executor: INodeExecutor) =>
      async (...[node, values, context]: Parameters<NodeExecutor>) =>
        (await executor.execute({ context, inputs: values, node })).data,
  });
  new WorkflowMediaGenerationExecutorRegistrarService(
    kinds,
    helper,
    dependency,
    never({ canPrepareImage: true }),
    ...Array.from({ length: 9 }, () => dependency),
  ).register(engine);
  new WorkflowLipSyncExecutorRegistrarService(
    kinds,
    helper,
    ...([dependency, dependency, dependency, dependency] as const),
  ).register(engine);
  registerStoryActions(engine, {
    base: '',
    byok: dependency,
    fal: dependency,
    files: dependency,
    generationKinds: kinds,
    helper,
    queue: dependency,
  });
  const step = steps.get(actionId);
  if (!step) throw new Error(`No step ${actionId}`);
  return step(
    {
      config: {
        brandId: user.brandId,
        model: actionId === 'lipSync' ? 'sync/lipsync-2' : 'some/model',
        scale: '2x',
        targetAspectRatio: '9:16',
        targetLanguage: 'es',
        voiceId: 'voice',
      },
      id: 'node',
      inputs: [],
      label: actionId,
      type: actionId,
    },
    new Map(Object.entries(inputs)),
    {
      organizationId: ORG,
      runId: 'run',
      userId: testId('user'),
      workflowId: 'workflow',
      workflowVersionId: 'version',
    },
  );
}

type Entrance = [
  name: string,
  kind: GenerationKind,
  start: (
    world: Dependencies & { calls: string[] },
  ) => Promise<unknown> | unknown,
];

const VIDEO_URL = 'https://api.test/videos/source';
const IMAGE_URL = 'https://api.test/images/source';

const ENTRANCES: Entrance[] = [
  [
    'image reframe',
    'image',
    (world) =>
      build(ImageReframeService, world).reframeImage(
        request,
        'image',
        user,
        never({}),
      ),
  ],
  [
    'image upscale',
    'image',
    (world) =>
      build(ImageUpscaleService, world).upscaleImage(
        request,
        'image',
        user,
        never({}),
      ),
  ],
  [
    'brand logo and banner',
    'image',
    (world) =>
      build(AssetsOperationsController, world).generate(
        request,
        user,
        never({
          category: AssetCategory.LOGO,
          parentId: user.brandId,
          parentType: AssetParent.BRAND,
          text: 'A logo',
        }),
      ),
  ],
  [
    'organization logo',
    'image',
    (world) =>
      build(OrganizationLogoGenerationService, world).generate(ORG, user),
  ],
  [
    'skill image',
    'image',
    (world) =>
      build(ImageGenerationHandler, world).execute(
        never({ organizationId: ORG }),
        { prompt: 'A cat' },
      ),
  ],
  [
    'influencer image',
    'image',
    (world) =>
      build(AiInfluencerService, world).generateImage(
        ORG,
        never({ prompt: 'A cat' }),
      ),
  ],
  [
    'pipeline image',
    'image',
    (world) =>
      build(StepExecutorService, world).execute(
        never({ model: 'fal', prompt: 'A cat', type: 'text-to-image' }),
        never({ organizationId: ORG }),
      ),
  ],
  [
    'partner image',
    'image',
    (world) =>
      build(ManagedInferenceService, world).execute(
        never({
          input: {},
          model: 'fal-ai/some-model',
          operation: 'image',
          provider: 'fal',
        }),
        never({ user }),
      ),
  ],
  [
    'pipeline video',
    'video',
    (world) =>
      build(StepExecutorService, world).execute(
        never({ imageUrl: IMAGE_URL, model: 'fal', type: 'image-to-video' }),
        never({ organizationId: ORG }),
      ),
  ],
  [
    'partner video',
    'video',
    (world) =>
      build(ManagedInferenceService, world).execute(
        never({
          input: { prompt: 'A cat' },
          model: 'fal-ai/some-model',
          operation: 'video',
          provider: 'fal',
        }),
        never({ user }),
      ),
  ],
  [
    'video upscale',
    'video',
    (world) =>
      build(VideoUpscaleService, world).upscaleVideo(
        request,
        user,
        'video',
        never({}),
      ),
  ],
  [
    'video reframe',
    'video',
    (world) =>
      build(VideosReframeController, world).reframeVideo(
        request,
        'video',
        user,
        never({}),
      ),
  ],
  [
    'lip sync',
    'video',
    (world) =>
      build(VideosLipSyncController, world).createLipSyncVideo(
        request,
        user,
        never({}),
      ),
  ],
  [
    'interpolation',
    'video',
    (world) =>
      build(BatchInterpolationController, world).createBatchInterpolation(
        request,
        never({ pairs: [] }),
        user,
      ),
  ],
  [
    'avatar video',
    'video',
    (world) =>
      build(AvatarVideoGenerationService, world).generateAvatarVideo(
        never({ text: 'Hello' }),
        never({ organizationId: ORG }),
      ),
  ],
  [
    'avatar clips',
    'video',
    (world) =>
      build(ClipperGenerationService, world).generateClips(
        never({ highlights: [{}], orgId: ORG }),
      ),
  ],
  [
    'template video',
    'video',
    (world) =>
      build(OpusProController, world).generateVideo(
        user,
        never({ templateId: 'template' }),
      ),
  ],
  [
    'music',
    'music',
    (world) =>
      build(MusicGenerationService, world).generateMusic(
        user,
        never({ text: 'A song' }),
        request,
      ),
  ],
  [
    'pipeline music',
    'music',
    (world) =>
      build(StepExecutorService, world).execute(
        never({ prompt: 'A song', type: 'text-to-music' }),
        never({ organizationId: ORG }),
      ),
  ],
  [
    'image step',
    'image',
    (world) => runStep(world, 'imageGen', { prompt: 'A cat' }),
  ],
  [
    'image upscale step',
    'image',
    (world) =>
      runStep(world, 'upscale', { media: IMAGE_URL }, IngredientCategory.IMAGE),
  ],
  [
    'image reframe step',
    'image',
    (world) =>
      runStep(world, 'reframe', { media: IMAGE_URL }, IngredientCategory.IMAGE),
  ],
  [
    'video step',
    'video',
    (world) => runStep(world, 'videoGen', { prompt: 'A cat' }),
  ],
  [
    'motion control step',
    'video',
    (world) =>
      runStep(world, 'motionControl', { image: IMAGE_URL, video: VIDEO_URL }),
  ],
  [
    'video upscale step',
    'video',
    (world) => runStep(world, 'upscale', { media: VIDEO_URL }),
  ],
  [
    'video reframe step',
    'video',
    (world) => runStep(world, 'reframe', { media: VIDEO_URL }),
  ],
  [
    'lip sync step',
    'video',
    (world) =>
      runStep(world, 'lipSync', {
        audio: 'https://api.test/voices/voice',
        video: VIDEO_URL,
      }),
  ],
  [
    'dubbing step',
    'video',
    (world) => runStep(world, 'localizeSpeech', { video: VIDEO_URL }),
  ],
  [
    'song step',
    'music',
    (world) => runStep(world, 'story.generate-song', { lyrics: 'La la' }),
  ],
];

/** Reads and log lines that may come before the refusal. */
const READS = new Set(['error', 'findOne', 'findOneSelect', 'log', 'warn']);

describe('every entrance to a generation provider', () => {
  it.each(ENTRANCES)(
    '%s is refused, before it charges or sends anything, when %s is off',
    async (_name, kind, start) => {
      const calls: string[] = [];
      const deps = Array.from({ length: 24 }, () => recorder(calls));

      await expect(
        (async () =>
          start({ calls, deps, kinds: generationKindsWithOff(kind) }))(),
      ).rejects.toMatchObject({ kind, status: 403 });
      expect(calls.filter((call) => !READS.has(call))).toEqual([]);
    },
  );

  it.each(ENTRANCES)(
    '%s is not refused when only the other kinds are off (%s stays on)',
    async (_name, kind, start) => {
      const calls: string[] = [];
      const deps = Array.from({ length: 24 }, () => recorder(calls));
      const others = (['image', 'music', 'video'] as const).filter(
        (other) => other !== kind,
      );

      const outcome = await (async () =>
        start({
          calls,
          deps,
          kinds: generationKindsWithOff(...others),
        }))().then(
        () => null,
        (error: unknown) => error,
      );
      expect(outcome).not.toBeInstanceOf(GenerationKindOffException);
    },
  );
});
