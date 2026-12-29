import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CaptionsService } from '@api/collections/captions/services/captions.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { VideosCaptionsController } from '@api/collections/videos/controllers/captions/videos-captions.controller';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ModuleRef } from '@nestjs/core';
import type { Request } from 'express';

vi.unmock('@genfeedai/prisma');

const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';
const BRAND = '44444444-4444-4444-8444-444444444444';
const OTHER_BRAND = '55555555-5555-4555-8555-555555555555';
const VIDEO = '66666666-6666-4666-8666-666666666666';
const DELETED_VIDEO = '77777777-7777-4777-8777-777777777777';
const FOREIGN_VIDEO = '88888888-8888-4888-8888-888888888888';
const CAPTION = '99999999-9999-4999-8999-999999999999';
const DELETED_CAPTION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FOREIGN_CAPTION = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const request = {
  originalUrl: '/v1/videos',
  params: {},
  query: {},
} as unknown as Request;

const user = {
  brandId: BRAND,
  id: USER,
  organizationId: ORG,
  userId: USER,
} as unknown as User;

describe('VideosCaptionsController', () => {
  let controller: VideosCaptionsController;
  let tables: ReturnType<typeof createInMemoryTables>;
  /** Jobs handed to the files service. */
  let jobs: Row[];
  /** What was uploaded, and what clients of the app were told. */
  let uploads: unknown[];
  let published: Row[];
  let outputPath: string | undefined;
  let isDeliveryAuthorized: boolean;
  let issued: { ids: string[]; organizationId: string }[];
  let issueError: Error | undefined;

  const rows = (table: string) => tables.table(table);
  const seedCaption = (row: Row) =>
    tables.insert('caption', {
      format: 'srt',
      ingredientId: VIDEO,
      language: 'en',
      organizationId: ORG,
      ...row,
    });
  const seedVideo = (row: Row) =>
    tables.insert('ingredient', {
      brandId: BRAND,
      category: 'VIDEO',
      organizationId: ORG,
      userId: USER,
      ...row,
    });

  beforeEach(() => {
    jobs = [];
    uploads = [];
    published = [];
    outputPath = undefined;
    isDeliveryAuthorized = false;
    issued = [];
    issueError = undefined;
    tables = createInMemoryTables({
      relations: {
        ingredient: {
          captions: {
            from: 'id',
            isMany: true,
            table: 'caption',
            to: 'ingredientId',
          },
          metadata: { from: 'metadataId', table: 'metadata', to: 'id' },
        },
      },
    });
    const prisma = createInMemoryPrisma(tables, {
      // The upload quota is summed in SQL.
      methods: () => ({ $queryRaw: async () => [{ bytes: 0 }] }),
      onQuery: (statement, args) => {
        if (statement.endsWith('.create'))
          args.data = { id: randomUUID(), ...(args.data as Row) };
      },
    }) as never;

    seedVideo({ id: VIDEO });
    seedVideo({ id: DELETED_VIDEO, isDeleted: true });
    seedVideo({ id: FOREIGN_VIDEO, organizationId: OTHER_ORG });

    const logger = createMockLogger();
    const moduleRef = {
      get: (token: unknown) => {
        if (token === IngredientsService) return ingredients;
        if (token === MetadataService) return metadata;
        return {};
      },
    } as unknown as ModuleRef;
    const ingredients = new IngredientsService(prisma, logger, moduleRef);
    const metadata = new MetadataService(prisma, logger);

    controller = new VideosCaptionsController(
      {
        get isAuthorizedMediaDeliveryEnabled() {
          return isDeliveryAuthorized;
        },
        ingredientsEndpoint: 'https://api.example.com',
      } as unknown as ConfigService,
      {
        uploadToS3: async (id: string, folder: string, source: unknown) => {
          uploads.push({ folder, id, source });
          return {
            duration: 8,
            publicUrl: 'https://cdn.example/videos/captioned.mp4',
            s3Key: 'videos/captioned.mp4',
          };
        },
      } as unknown as FilesClientService,
      new CaptionsService(prisma, logger),
      {
        processVideo: async (job: Row) => {
          jobs.push(job);
          return { jobId: 'job-1' };
        },
        // Without an output the job stays pending for the rest of the test.
        waitForJob: () =>
          outputPath
            ? Promise.resolve({ outputPath })
            : new Promise(() => undefined),
      } as unknown as FileQueueService,
      ingredients,
      logger,
      metadata,
      new SharedService(moduleRef),
      new VideosService(prisma, logger, moduleRef),
      new NotificationsPublisherService(
        {
          publish: async (channel: string, data: Row) => {
            published.push({ channel, data });
          },
        } as never,
        {} as never,
      ),
      {
        issueServerPublish: async (organizationId: string, ids: string[]) => {
          issued.push({ ids, organizationId });
          if (issueError) throw issueError;
          return new Map(
            ids.map((id) => [id, `https://authorized.test/${id}?grant`]),
          );
        },
      } as unknown as AuthorizedMediaUrlService,
    );
  });

  const outputs = () =>
    rows('ingredient').filter((row) => row.parentId === VIDEO);
  const list = (videoId: string, caller: User = user) =>
    controller.getCaptions(request, caller, videoId, new BaseQueryDto());
  const burn = (
    body: { caption?: string },
    videoId = VIDEO,
    caller: User = user,
  ) => controller.createVideoWithCaptions(request, caller, videoId, body);
  const notFound = { status: 404 };
  const expectNothingMade = () => {
    expect(outputs()).toEqual([]);
    expect(jobs).toEqual([]);
  };

  describe('listing captions', () => {
    beforeEach(() => {
      seedCaption({ content: 'Mine', id: CAPTION });
      seedCaption({
        content: 'Removed',
        id: DELETED_CAPTION,
        isDeleted: true,
      });
      seedCaption({
        content: 'Theirs',
        id: FOREIGN_CAPTION,
        organizationId: OTHER_ORG,
      });
      seedCaption({
        content: 'Another video',
        id: randomUUID(),
        ingredientId: randomUUID(),
      });
    });

    it("lists only the video's live captions from the caller's organization", async () => {
      await expect(list(VIDEO)).resolves.toMatchObject({
        data: [{ id: CAPTION }],
      });
    });

    it.each([
      ['a deleted video', DELETED_VIDEO],
      ["another organization's video", FOREIGN_VIDEO],
      ['a video that does not exist', randomUUID()],
    ])('answers not found for %s', async (_case, videoId) => {
      await expect(list(videoId)).rejects.toMatchObject(notFound);
    });

    it('hides the video from a key limited to another brand', async () => {
      const limitedTo = (brandId: string) => ({
        ...user,
        allowedBrandIds: [brandId],
      });

      await expect(list(VIDEO, limitedTo(OTHER_BRAND))).rejects.toMatchObject(
        notFound,
      );
      await expect(list(VIDEO, limitedTo(BRAND))).resolves.toMatchObject({
        data: [{ id: CAPTION }],
      });
    });
  });

  describe('burning captions into a video', () => {
    const captionContent = () =>
      (jobs[0]?.params as Row | undefined)?.captionContent;

    it('creates a processing child video and queues the caption on the source', async () => {
      seedCaption({ content: 'Test caption', id: CAPTION });

      const result = await burn({ caption: CAPTION });

      const [output] = outputs();
      expect(output).toMatchObject({
        brandId: BRAND,
        organizationId: ORG,
        parentId: VIDEO,
        status: 'PROCESSING',
        userId: USER,
      });
      expect(result).toMatchObject({ data: { id: output.id } });
      expect(jobs).toMatchObject([
        {
          ingredientId: output.id,
          organizationId: ORG,
          params: {
            captionContent: 'Test caption',
            inputPath: `https://api.example.com/videos/${VIDEO}`,
          },
          type: 'add-captions',
          userId: USER,
        },
      ]);
    });

    it('stores the captioned file and announces it when the job ends', async () => {
      seedCaption({ content: 'Test caption', id: CAPTION });
      outputPath = '/nonexistent-genfeed-test/captioned.mp4';

      await burn({ caption: CAPTION });
      await vi.waitFor(() => expect(published).toHaveLength(1));

      const [output] = outputs();
      expect(uploads).toEqual([
        {
          folder: 'videos',
          id: output.id,
          source: {
            discardAfterUpload: true,
            path: outputPath,
            type: 'file',
          },
        },
      ]);
      expect(output).toMatchObject({
        s3Key: 'videos/captioned.mp4',
        status: 'GENERATED',
        transformations: ['CAPTIONED'],
      });
      const metadata = rows('metadata').find(
        (row) => row.id === output.metadataId,
      );
      expect(metadata).toMatchObject({ duration: 8 });
      expect(metadata).not.toHaveProperty('publicUrl');
      expect(published[0].data).toMatchObject({ userId: USER });
    });

    it('hands the job an authorized URL for the source when delivery is authorized', async () => {
      seedCaption({ content: 'Test caption', id: CAPTION });
      isDeliveryAuthorized = true;

      await burn({ caption: CAPTION });

      expect(issued).toEqual([{ ids: [VIDEO], organizationId: ORG }]);
      expect(jobs).toMatchObject([
        { params: { inputPath: `https://authorized.test/${VIDEO}?grant` } },
      ]);
    });

    it('queues nothing when the source URL cannot be authorized', async () => {
      seedCaption({ content: 'Test caption', id: CAPTION });
      isDeliveryAuthorized = true;
      issueError = new Error('Scoped media unavailable');

      await expect(burn({ caption: CAPTION })).rejects.toThrow(
        'Scoped media unavailable',
      );

      expect(jobs).toEqual([]);
    });

    it.each([
      ['a deleted video', DELETED_VIDEO, user],
      ["another organization's video", FOREIGN_VIDEO, user],
      ['a video that does not exist', randomUUID(), user],
      [
        'a video outside the brands of the key',
        VIDEO,
        { ...user, allowedBrandIds: [OTHER_BRAND] },
      ],
    ])('makes nothing for %s', async (_case, videoId, caller) => {
      seedCaption({ content: 'Test caption', id: CAPTION });

      await expect(
        burn({ caption: CAPTION }, videoId, caller),
      ).rejects.toMatchObject(notFound);

      expectNothingMade();
    });

    it.each([
      ['a deleted caption', { id: DELETED_CAPTION, isDeleted: true }],
      [
        "another organization's caption",
        { id: FOREIGN_CAPTION, organizationId: OTHER_ORG },
      ],
    ])('makes nothing for %s named by id', async (_case, caption) => {
      seedCaption({ content: 'Hidden', ...caption });

      await expect(burn({ caption: caption.id })).rejects.toMatchObject(
        notFound,
      );

      expectNothingMade();
    });

    it("falls back to the video's first live caption from the same organization", async () => {
      seedCaption({
        content: 'Deleted',
        id: DELETED_CAPTION,
        isDeleted: true,
      });
      seedCaption({
        content: 'Theirs',
        id: FOREIGN_CAPTION,
        organizationId: OTHER_ORG,
      });
      seedCaption({ content: 'Mine', id: CAPTION });

      await burn({});

      expect(captionContent()).toBe('Mine');
    });

    it('makes nothing when every caption of the video is deleted', async () => {
      seedCaption({
        content: 'Deleted',
        id: DELETED_CAPTION,
        isDeleted: true,
      });

      await expect(burn({})).rejects.toMatchObject(notFound);

      expectNothingMade();
    });
  });
});
