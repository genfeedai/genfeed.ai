import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { isRowInFilter } from '@api-test/fixtures/brand-limited-lookup.fixture';
import { HttpException } from '@nestjs/common';
import type { Request } from 'express';

vi.mock('@api/collections/ingredients/services/ingredients.service', () => ({
  IngredientsService: class {},
}));
vi.mock('@api/collections/metadata/services/metadata.service', () => ({
  MetadataService: class {},
}));
vi.mock('@api/services/files-microservice/client/files-client.service', () => ({
  FilesClientService: class {},
}));
vi.mock(
  '@api/services/notifications/publisher/notifications-publisher.service',
  () => ({ NotificationsPublisherService: class {} }),
);
vi.mock('@api/shared/services/shared/shared.service', () => ({
  SharedService: class {},
}));
vi.mock('@api/collections/videos/services/videos.service', () => ({
  VideosService: class {},
}));

import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { VideosEffectsController } from '@api/collections/videos/controllers/transformations/effects/videos-effects.controller';
import type { VideosService } from '@api/collections/videos/services/videos.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { SharedService } from '@api/shared/services/shared/shared.service';
import {
  type IngredientWorldRow,
  ingredientRowWorld,
} from '@api-test/fixtures/ingredient-row.world';
import { metadataTableWorld } from '@api-test/fixtures/metadata-row.world';
import {
  IngredientRelationKind,
  IngredientStatus,
  TransformationCategory,
  WebSocketEventType,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';

const mockRequest = {
  originalUrl: '/api/videos',
  params: {},
  query: {},
} as unknown as Request;

const brandId = testId('brand');
const organizationId = testId('org');
const userId = testId('user');
const videoId = testId('video');

const mockUser = {
  brandId,
  id: 'user_123',
  organizationId,
  userId,
} as unknown as User;

// A path that cannot exist, so the mirror cleanup takes its warning branch.
const OUTPUT_PATH = '/nonexistent-genfeed-test/video.mp4';

interface Harness {
  controller: VideosEffectsController;
  createdMedia: Array<Record<string, unknown>>;
  errors: string[];
  failures: string[];
  ingredients: IngredientWorldRow[];
  issuedUrls: Array<{ ids: string[]; organizationId: string }>;
  jobs: Array<Record<string, unknown>>;
  metadata: Map<string, Record<string, unknown>>;
  published: Array<{ eventType: string; id: string }>;
  uploadSources: unknown[];
}

function makeHarness(options: {
  authorizedUrl?: string | Error;
  /** Runs while the files worker processes the job, e.g. a user cancel. */
  duringJob?: (ingredients: IngredientWorldRow[]) => void;
  failMediaCreation?: boolean;
  videos?: Array<{
    brandId: string;
    id: string;
    organizationId: string;
    userId: string;
  }>;
}): Harness {
  const videos = options.videos ?? [
    { brandId, id: videoId, organizationId, userId },
  ];
  const harness: Omit<Harness, 'controller'> = {
    createdMedia: [],
    errors: [],
    uploadSources: [],
    failures: [],
    ingredients: [],
    issuedUrls: [],
    jobs: [],
    metadata: new Map(),
    published: [],
  };

  const configService = {
    ingredientsEndpoint: 'https://api.example.com',
    isAuthorizedMediaDeliveryEnabled: options.authorizedUrl !== undefined,
  };
  const authorizedMediaUrls = {
    issueServerPublish: async (organization: string, ids: string[]) => {
      harness.issuedUrls.push({ ids, organizationId: organization });
      if (options.authorizedUrl instanceof Error) {
        throw options.authorizedUrl;
      }
      return new Map([[videoId, options.authorizedUrl]]);
    },
  };
  const fileQueueService = {
    processVideo: async (job: Record<string, unknown>) => {
      harness.jobs.push(job);
      return { jobId: `job-${harness.jobs.length}` };
    },
    waitForJob: async () => {
      options.duringJob?.(harness.ingredients);
      return { outputPath: OUTPUT_PATH };
    },
  };
  const filesClientService = {
    uploadToS3: async (id: string, _type: string, source: unknown) => {
      harness.uploadSources.push(source);
      return {
        duration: 8,
        publicUrl: `https://cdn.example/videos/${id}.mp4`,
        s3Key: `videos/${id}.mp4`,
      };
    },
  };
  const ingredientsService = {
    patch: async (id: string, update: Record<string, unknown>) => {
      for (const row of harness.ingredients) {
        await ingredientRowWorld(row).patch(id, update);
      }
    },
    patchAll: async (
      filter: Record<string, unknown>,
      update: Record<string, unknown>,
    ) => {
      let modifiedCount = 0;
      for (const row of harness.ingredients) {
        modifiedCount += (
          await ingredientRowWorld(row).patchAll(filter, update)
        ).modifiedCount;
      }
      return { modifiedCount };
    },
  };
  const loggerService = createMockLogger({
    error: (message: string) => {
      harness.errors.push(message);
    },
  });
  const sharedService = {
    createMediaDocuments: async (
      _user: User,
      input: Record<string, unknown>,
    ) => {
      if (options.failMediaCreation) {
        throw new Error('DB error');
      }
      harness.createdMedia.push(input);
      const n = harness.createdMedia.length;
      harness.ingredients.push({
        id: `ingredient-${n}`,
        isDeleted: false,
        organizationId: input.organizationId,
        status: input.status,
      });
      return {
        ingredientData: { id: `ingredient-${n}` },
        metadataData: { id: `metadata-${n}` },
      };
    },
  };
  const videosService = {
    findOne: async ({
      isDeleted: _isDeleted,
      ...where
    }: Record<string, unknown>) =>
      videos.find((video) => isRowInFilter(video, where)) ?? null,
  };
  const websocketService = {
    publishMediaFailed: async (url: string) => {
      harness.failures.push(url);
    },
    publishVideoComplete: async (
      _url: string,
      event: { eventType: string; id: string },
    ) => {
      harness.published.push({ eventType: event.eventType, id: event.id });
    },
  };

  const controller = new VideosEffectsController(
    asConfigService(configService),
    fileQueueService as unknown as FileQueueService,
    filesClientService as unknown as FilesClientService,
    ingredientsService as unknown as IngredientsService,
    loggerService,
    metadataTableWorld(harness.metadata) as unknown as MetadataService,
    sharedService as unknown as SharedService,
    videosService as unknown as VideosService,
    websocketService as unknown as NotificationsPublisherService,
    authorizedMediaUrls as unknown as AuthorizedMediaUrlService,
  );
  return { ...harness, controller };
}

describe('VideosEffectsController', () => {
  it('reverses a video into a new generated ingredient and announces it', async () => {
    const harness = makeHarness({});

    await expect(
      harness.controller.reverseVideo(mockRequest, mockUser, videoId),
    ).resolves.toMatchObject({ data: { id: 'ingredient-1' } });

    expect(harness.createdMedia).toEqual([
      expect.objectContaining({
        brandId,
        organizationId,
        parentId: videoId,
        relationKind: IngredientRelationKind.TRANSFORMATION,
        status: IngredientStatus.PROCESSING,
      }),
    ]);
    expect(harness.jobs).toEqual([
      expect.objectContaining({
        ingredientId: 'ingredient-1',
        params: { inputPath: `https://api.example.com/videos/${videoId}` },
        room: 'user:user_123',
        type: 'reverse-video',
        userId,
      }),
    ]);
    await vi.waitFor(() =>
      expect(harness.published).toEqual([
        { eventType: WebSocketEventType.VIDEO_REVERSED, id: 'ingredient-1' },
      ]),
    );
    expect(harness.ingredients).toEqual([
      {
        id: 'ingredient-1',
        isDeleted: false,
        organizationId,
        s3Key: 'videos/ingredient-1.mp4',
        status: IngredientStatus.GENERATED,
        transformations: [TransformationCategory.REVERSED],
      },
    ]);
    expect(harness.uploadSources).toEqual([
      { discardAfterUpload: true, path: OUTPUT_PATH, type: 'file' },
    ]);
    expect(harness.metadata).toEqual(
      new Map([['metadata-1', { duration: 8 }]]),
    );
  });

  it('keeps a reversal the user cancelled while it ran failed and silent (#9735)', async () => {
    const harness = makeHarness({
      duringJob: ([ingredient]) => {
        Object.assign(ingredient, {
          generationError: 'Cancelled by user',
          status: IngredientStatus.FAILED,
        });
      },
    });

    await harness.controller.reverseVideo(mockRequest, mockUser, videoId);
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(harness.ingredients).toEqual([
      {
        generationError: 'Cancelled by user',
        id: 'ingredient-1',
        isDeleted: false,
        organizationId,
        status: IngredientStatus.FAILED,
      },
    ]);
    expect(harness.published).toEqual([]);
  });

  it('mirrors a video into a new generated ingredient and announces it', async () => {
    const harness = makeHarness({});

    await expect(
      harness.controller.mirrorVideo(mockRequest, mockUser, videoId),
    ).resolves.toMatchObject({ data: { id: 'ingredient-1' } });

    expect(harness.createdMedia).toEqual([
      expect.objectContaining({
        parentId: videoId,
        relationKind: IngredientRelationKind.TRANSFORMATION,
      }),
    ]);
    expect(harness.jobs).toEqual([
      expect.objectContaining({ type: 'mirror-video' }),
    ]);
    await vi.waitFor(() =>
      expect(harness.published).toEqual([
        { eventType: WebSocketEventType.VIDEO_MIRRORED, id: 'ingredient-1' },
      ]),
    );
    expect(harness.ingredients[0]).toMatchObject({
      status: IngredientStatus.GENERATED,
      transformations: [TransformationCategory.MIRRORED],
    });
    expect(harness.uploadSources).toEqual([
      { discardAfterUpload: true, path: OUTPUT_PATH, type: 'file' },
    ]);
  });

  it('makes a repost variant with every picked change as one linked version', async () => {
    const harness = makeHarness({});

    await expect(
      harness.controller.repostVariant(mockRequest, mockUser, videoId, {
        isMirrored: true,
        speed: 1.1,
        trimStartSeconds: 2,
        zoom: 1.05,
      }),
    ).resolves.toMatchObject({ data: { id: 'ingredient-1' } });

    expect(harness.createdMedia).toEqual([
      expect.objectContaining({
        parentId: videoId,
        relationKind: IngredientRelationKind.TRANSFORMATION,
        status: IngredientStatus.PROCESSING,
      }),
    ]);
    expect(harness.jobs).toEqual([
      expect.objectContaining({
        params: {
          inputPath: `https://api.example.com/videos/${videoId}`,
          isMirrored: true,
          speed: 1.1,
          trimStartSeconds: 2,
          zoom: 1.05,
        },
        type: 'repost-variant-video',
      }),
    ]);
    await vi.waitFor(() =>
      expect(harness.published).toEqual([
        { eventType: WebSocketEventType.VIDEO_VARIANT, id: 'ingredient-1' },
      ]),
    );
    expect(harness.ingredients[0]).toMatchObject({
      status: IngredientStatus.GENERATED,
      transformations: [
        TransformationCategory.EDITED,
        TransformationCategory.MIRRORED,
      ],
    });
    expect(harness.uploadSources).toEqual([
      { discardAfterUpload: true, path: OUTPUT_PATH, type: 'file' },
    ]);
  });

  it('does not tag a variant as mirrored when only the speed changed', async () => {
    const harness = makeHarness({});

    await harness.controller.repostVariant(mockRequest, mockUser, videoId, {
      speed: 1.1,
    });

    await vi.waitFor(() =>
      expect(harness.ingredients[0]).toMatchObject({
        status: IngredientStatus.GENERATED,
        transformations: [TransformationCategory.EDITED],
      }),
    );
  });

  it('refuses a repost variant that changes nothing before creating anything', async () => {
    const harness = makeHarness({});

    await expect(
      harness.controller.repostVariant(mockRequest, mockUser, videoId, {}),
    ).rejects.toThrow('Pick at least one change');
    expect(harness.createdMedia).toEqual([]);
    expect(harness.jobs).toEqual([]);
  });

  it('creates no repost child when the source URL cannot be issued', async () => {
    const harness = makeHarness({
      authorizedUrl: new Error('Scoped media unavailable'),
    });

    await expect(
      harness.controller.repostVariant(mockRequest, mockUser, videoId, {
        isMirrored: true,
      }),
    ).rejects.toThrow('Scoped media unavailable');
    expect(harness.createdMedia).toEqual([]);
    expect(harness.ingredients).toEqual([]);
    expect(harness.jobs).toEqual([]);
  });

  it('returns not found for a repost variant of an unknown video', async () => {
    const harness = makeHarness({});

    await expect(
      harness.controller.repostVariant(mockRequest, mockUser, 'nonexistent', {
        isMirrored: true,
      }),
    ).rejects.toThrow(HttpException);
    expect(harness.createdMedia).toEqual([]);
    expect(harness.jobs).toEqual([]);
  });

  it('uses the freshly authorized source URL when media delivery is activated', async () => {
    const harness = makeHarness({
      authorizedUrl: 'https://authorized.test/random-source?signature=grant',
    });

    await harness.controller.reverseVideo(mockRequest, mockUser, videoId);

    expect(harness.issuedUrls).toEqual([{ ids: [videoId], organizationId }]);
    expect(harness.jobs[0]?.params).toEqual({
      inputPath: 'https://authorized.test/random-source?signature=grant',
    });
  });

  it('rejects an issuer scope denial before queueing a transformation', async () => {
    const harness = makeHarness({
      authorizedUrl: new Error('Scoped media unavailable'),
    });

    await expect(
      harness.controller.reverseVideo(mockRequest, mockUser, videoId),
    ).rejects.toThrow('Scoped media unavailable');
    expect(harness.jobs).toEqual([]);
    expect(harness.createdMedia).toEqual([]);
  });

  it('creates no mirrored child when the source cannot be resolved', async () => {
    const harness = makeHarness({
      authorizedUrl: new Error('Scoped media unavailable'),
    });

    await expect(
      harness.controller.mirrorVideo(mockRequest, mockUser, videoId),
    ).rejects.toThrow('Scoped media unavailable');
    expect(harness.createdMedia).toEqual([]);
    expect(harness.jobs).toEqual([]);
  });

  it.each([
    ['reverseVideo', 'an unknown video', 'nonexistent'],
    ['mirrorVideo', 'an unknown video', 'nonexistent'],
    ['reverseVideo', "another user's video", videoId],
  ] as const)('%s returns not found for %s', async (method, _label, id) => {
    const harness = makeHarness({
      videos: [
        {
          brandId,
          id: videoId,
          organizationId,
          userId: testId('user', 2),
        },
      ],
    });

    await expect(
      harness.controller[method](mockRequest, mockUser, id),
    ).rejects.toThrow(HttpException);
    expect(harness.createdMedia).toEqual([]);
    expect(harness.jobs).toEqual([]);
  });

  it('logs and rethrows when the mirror ingredient cannot be created', async () => {
    const harness = makeHarness({ failMediaCreation: true });

    await expect(
      harness.controller.mirrorVideo(mockRequest, mockUser, videoId),
    ).rejects.toThrow('DB error');
    expect(harness.errors).toContainEqual(
      expect.stringMatching(/^VideosEffectsController .* failed$/),
    );
    expect(harness.jobs).toEqual([]);
  });

  it.each([
    [
      'reverse',
      (harness: Harness, user: User) =>
        harness.controller.reverseVideo(mockRequest, user, videoId),
    ],
    [
      'mirror',
      (harness: Harness, user: User) =>
        harness.controller.mirrorVideo(mockRequest, user, videoId),
    ],
    [
      'repost variant',
      (harness: Harness, user: User) =>
        harness.controller.repostVariant(mockRequest, user, videoId, {
          speed: 1.1,
        }),
    ],
  ])(
    'keeps a key limited to some brands on videos of those brands for %s',
    async (_label, run) => {
      const harness = makeHarness({});

      await expect(
        run(harness, { ...mockUser, allowedBrandIds: [testId('brand', 2)] }),
      ).rejects.toThrow(HttpException);
      expect(harness.jobs).toEqual([]);

      await run(harness, { ...mockUser, allowedBrandIds: [brandId] });
      expect(harness.jobs).toHaveLength(1);
    },
  );
});
