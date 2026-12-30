import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { NOW } from '@api/collections/credits/services/credits.world.testing';
import type { ImageEditDto } from '@api/collections/images/dto/image-edit.dto';
import { ImageUpscaleService } from '@api/collections/images/services/image-upscale.service';
import {
  createMediaBillingWorld,
  MEDIA_BRAND,
  MEDIA_ORG,
  MEDIA_USER,
  type MediaBillingWorld,
} from '@api/collections/images/services/media-billing.world.testing';
import type { RequestWithSelectedModel } from '@api/helpers/guards/models/request-with-selected-model.interface';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { findMediaWithoutKey } from '@api/services/media-urls/stored-media.testing';
import type { CrunPromptBuilder } from '@api/services/prompt-builder/builders/crun-prompt.builder';
import { ReplicatePromptBuilder } from '@api/services/prompt-builder/builders/replicate-prompt.builder';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  ActivityKey,
  ImageFormat,
  IngredientCategory,
  UpscaleFactor,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { asConfigService } from '@libs/config/config.mock';
import type { ConfigService } from '@libs/config/config.service';
import { HttpStatus } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');
vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  usesMeteredCredits: () => true,
}));

const SOURCE = '55555555-5555-4555-8555-555555555555';
const OTHER_BRAND = '66666666-6666-4666-8666-666666666666';
const SOURCE_URL = `https://media.test/images/${SOURCE}`;
const MODEL = MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE;

const body: ImageEditDto = {
  enhanceModel: 'Standard V2',
  faceEnhancement: false,
  faceEnhancementCreativity: 0.25,
  faceEnhancementStrength: 0.6,
  model: MODEL,
  outputFormat: ImageFormat.PNG,
  subjectDetection: 'All',
  upscaleFactor: UpscaleFactor._2X,
};

describe('ImageUpscaleService.upscaleImage', () => {
  let world: MediaBillingWorld;
  /** What Replicate was asked to run. */
  let runs: { input: Row; model: string }[];
  /** How Replicate answers: an id, or nothing when it refuses. */
  let answer: () => Promise<string | null>;
  let config: ConfigService;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    world = createMediaBillingWorld();
    runs = [];
    answer = async () => 'replicate-1';
    config = asConfigService({
      get: () => undefined,
      ingredientsEndpoint: 'https://media.test',
      isDevelopment: false,
    });
    world.seed('metadata', { id: 'source-metadata' });
    world.seed('ingredient', {
      brandId: MEDIA_BRAND,
      category: IngredientCategory.IMAGE,
      id: SOURCE,
      metadataId: 'source-metadata',
      organizationId: MEDIA_ORG,
      status: 'GENERATED',
      userId: MEDIA_USER,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const service = (
    authorizedMediaUrls: unknown = { findStoredMedia: findMediaWithoutKey },
  ) =>
    new ImageUpscaleService(
      generationKindsWithOff(),
      world.activityRecorder,
      config,
      world.failedGenerations,
      world.images,
      world.logger,
      world.metadata,
      new PromptBuilderService(
        world.logger,
        {} as never,
        new ReplicatePromptBuilder(config),
        {} as CrunPromptBuilder,
      ),
      {
        runModel: async (model: string, input: Row) => {
          runs.push({ input, model });
          return answer();
        },
      } as unknown as ReplicateService,
      world.shared,
      world.publisher,
      world.billing,
      authorizedMediaUrls as AuthorizedMediaUrlService | undefined,
    );
  const upscale = async (
    params: {
      body?: ImageEditDto;
      user?: User;
      imageId?: string;
      authorizedMediaUrls?: unknown;
    } = {},
  ) => {
    const request = await world.guardedRequest(5);
    const result = service(params.authorizedMediaUrls).upscaleImage(
      request as unknown as RequestWithSelectedModel,
      params.imageId ?? SOURCE,
      params.user ?? world.user,
      params.body ?? body,
    );
    return result;
  };
  const outputs = () =>
    world.rows('ingredient').filter((row) => row.id !== SOURCE);
  const outputMetadata = () =>
    world
      .rows('metadata')
      .find((row) => row.id === outputs()[0].metadataId) as Row;
  const holdFor = (workloadId: unknown) =>
    world
      .rows('creditReservation')
      .find((row) => row.workloadId === workloadId) as Row;
  const expectNothingMade = () => {
    expect(outputs()).toEqual([]);
    expect(world.rows('activity')).toEqual([]);
    expect(runs).toEqual([]);
  };

  it('stores a processing output under the parent, funds it and sends Topaz the source', async () => {
    const result = await upscale();

    const [output] = outputs();
    expect(result.id).toBe(output.id);
    expect(output).toMatchObject({
      brandId: MEDIA_BRAND,
      category: 'IMAGE',
      organizationId: MEDIA_ORG,
      parentId: SOURCE,
      relationKind: 'TRANSFORMATION',
      status: 'PROCESSING',
      transformations: ['UPSCALED'],
      userId: MEDIA_USER,
    });
    expect(outputMetadata()).toMatchObject({
      extension: 'PNG',
      externalId: 'replicate-1',
      model: MODEL,
    });
    expect(holdFor(output.id)).toMatchObject({
      amount: 5,
      status: 'RESERVED',
    });
    expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 5 });
    // Topaz runs with the settings that were chosen, not with its defaults.
    expect(runs).toEqual([
      {
        input: {
          enhance_model: body.enhanceModel,
          face_enhancement: body.faceEnhancement,
          face_enhancement_creativity: body.faceEnhancementCreativity,
          face_enhancement_strength: body.faceEnhancementStrength,
          image: SOURCE_URL,
          output_format: body.outputFormat,
          subject_detection: body.subjectDetection,
          upscale_factor: body.upscaleFactor,
        },
        model: MODEL,
      },
    ]);
    expect(world.rows('activity')).toEqual([
      expect.objectContaining({
        action: ActivityKey.IMAGE_UPSCALE_PROCESSING,
        brandId: MEDIA_BRAND,
        entityId: output.id,
        organizationId: MEDIA_ORG,
        userId: MEDIA_USER,
      }),
    ]);
    const { value } = world.rows('activity')[0].data as Row;
    expect(JSON.parse(String(value))).toEqual({
      ingredientId: output.id,
      model: MODEL,
      sourceId: SOURCE,
      type: 'transformation',
    });
    expect(world.published).toEqual([
      {
        channel: 'background-task-update',
        data: expect.objectContaining({
          activityId: world.rows('activity')[0].id,
          label: 'Image Upscale',
          progress: 0,
          status: 'processing',
          taskId: output.id,
          userId: MEDIA_USER,
        }),
      },
    ]);
  });

  it('fills in the Topaz defaults for settings left out', async () => {
    await upscale({
      body: {
        enhanceModel: '',
        subjectDetection: '',
      } as unknown as ImageEditDto,
    });

    expect(outputMetadata().extension).toBe('JPG');
    expect(runs[0].input).toMatchObject({
      enhance_model: 'Low Resolution V2',
      face_enhancement: true,
      face_enhancement_creativity: 0.5,
      face_enhancement_strength: 0.8,
      output_format: 'jpg',
      subject_detection: 'Foreground',
      upscale_factor: '4x',
    });
  });

  it.each([
    'caller-selected-upscale-model',
    'owner/model:provider-version',
    'fal-ai/other-model',
    '',
  ])('refuses the model %j before anything is made', async (model) => {
    await expect(upscale({ body: { ...body, model } })).rejects.toMatchObject({
      response: {
        detail: 'This operation supports Topaz image upscaling only.',
        title: 'Unsupported image upscale model',
      },
      status: HttpStatus.BAD_REQUEST,
    });
    expectNothingMade();
  });

  const missingParent = {
    response: {
      detail: 'Parent image is required',
      title: 'Invalid parent ingredient',
    },
    status: HttpStatus.BAD_REQUEST,
  };

  it("does not upscale another organization's image", async () => {
    Object.assign(world.rows('ingredient')[0], { organizationId: 'org-2' });

    await expect(upscale()).rejects.toMatchObject(missingParent);
    expectNothingMade();
  });

  it('keeps a key limited to some brands on images of those brands', async () => {
    const limitedTo = (allowedBrandIds: string[]) =>
      upscale({ user: { ...world.user, allowedBrandIds } });

    await expect(limitedTo([OTHER_BRAND])).rejects.toMatchObject(missingParent);
    expectNothingMade();

    await limitedTo([MEDIA_BRAND]);
    expect(outputs()).toHaveLength(1);
  });

  it('files the output under the session id when the caller has no user id', async () => {
    await upscale({
      user: { ...world.user, userId: undefined } as unknown as User,
    });

    expect(outputs()[0].userId).toBe(MEDIA_USER);
  });

  const expectFailedAndFreed = (reason: string) => {
    const [output] = outputs();
    expect(output).toMatchObject({
      generationError: reason,
      status: 'FAILED',
    });
    expect(holdFor(output.id).status).toBe('RELEASED');
    expect(world.wallet).toMatchObject({ balance: 1000, heldAmount: 0 });
    expect(world.published.map((event) => event.data)).toContainEqual(
      expect.objectContaining({
        error: reason,
        path: `/images/${output.id}`,
        userId: MEDIA_USER,
      }),
    );
  };

  it('fails the output and frees its credits when Replicate starts nothing', async () => {
    answer = async () => null;

    const result = await upscale();

    expect(result.id).toBe(outputs()[0].id);
    expect(outputMetadata()).not.toHaveProperty('externalId');
    expectFailedAndFreed('Generation failed');
  });

  it('fails the output with the reason and frees its credits when Replicate throws', async () => {
    answer = async () => {
      throw new Error('provider failed');
    };

    const result = await upscale();

    expect(result.id).toBe(outputs()[0].id);
    expectFailedAndFreed('provider failed');
    expect(world.errors).toContain(
      'ImagesTransformationsController upscaleImage failed',
    );
  });

  it('keeps an accepted upscale funded and queues recovery when its provider id cannot be stored', async () => {
    world.failures.push({
      error: 'metadata unavailable',
      statement: 'metadata.update',
    });

    await upscale();

    const [output] = outputs();
    expect(output.status).toBe('PROCESSING');
    expect(holdFor(output.id).status).toBe('RESERVED');
    expect(world.wallet.heldAmount).toBe(5);
    expect(world.jobs).toEqual([
      expect.objectContaining({
        acceptedGeneration: {
          externalId: 'replicate-1',
          ingredientId: output.id,
        },
        organizationId: MEDIA_ORG,
        userId: MEDIA_USER,
      }),
    ]);
  });

  it('sends a freshly signed source URL when media delivery is authorized', async () => {
    Object.assign(config, { isAuthorizedMediaDeliveryEnabled: true });
    const granted = `${SOURCE_URL}?Signature=fresh`;

    await upscale({
      authorizedMediaUrls: {
        issueServerPublish: async (organizationId: string, ids: string[]) =>
          new Map(
            organizationId === MEDIA_ORG ? ids.map((id) => [id, granted]) : [],
          ),
      },
    });

    expect(runs[0].input.image).toBe(granted);
  });

  it('sends nothing when the source cannot be authorized', async () => {
    Object.assign(config, { isAuthorizedMediaDeliveryEnabled: true });

    await expect(
      upscale({
        authorizedMediaUrls: {
          issueServerPublish: async () => {
            throw new Error('Source denied');
          },
        },
      }),
    ).rejects.toThrow('Source denied');
    expectNothingMade();
  });
});
