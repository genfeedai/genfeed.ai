import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { DIRECT_UPLOAD_WINDOW_SECONDS } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { UPLOADED_STORAGE_QUOTA_BYTES } from '@api/collections/ingredients/utils/uploaded-storage-quota.util';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  type PresignedUploadOptions,
  PresignedUploadService,
} from '@api/services/uploads/presigned-upload.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  AssetScope,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { HttpStatus } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';

vi.unmock('@genfeedai/prisma');

const ORG = testId('org');
const OTHER_ORG = testId('org', 2);
const BRAND = testId('brand');
const CURRENT_BRAND = testId('brand', 2);
const USER_ID = testId('user');
const OTHER_USER = testId('user', 2);
const UPLOAD = testId('ingredient');

const MEGABYTE = 1024 * 1024;
const GIGABYTE = 1024 * MEGABYTE;

const user = {
  brandId: BRAND,
  id: 'account-1',
  organizationId: ORG,
  userId: USER_ID,
} as unknown as User;

/** First bytes of a stored object. */
const PNG_HEAD = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d,
]);
const JPEG_HEAD = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const SVG_HEAD = new TextEncoder().encode('<svg xmlns="http://www.w3');

const IMAGE_FACTS = { hasAudio: false, height: 1080, size: 2048, width: 1920 };

interface StoredObject {
  head: Uint8Array;
  /** What the files service reads from the file. */
  facts?: Row;
  totalBytes?: number;
}

/** Object storage behind the files service and its signed URLs. */
function createStorage() {
  const objects = new Map<string, StoredObject>();
  const storage = {
    objects,
    /** Upload grants that were signed. */
    grants: [] as unknown[][],
    /** Objects the files service was asked to read metadata from. */
    processed: [] as unknown[][],
    /** Public destination key to the object copied there. */
    publicTree: new Map<string, string>(),
    cdn: 'https://cdn.genfeed.ai',
    uploadMethod: undefined as 'POST_JSON' | 'PUT' | undefined,
    signedKey: undefined as { value?: string } | undefined,
    downloadError: undefined as Error | undefined,
    processError: undefined as unknown,
    deleteError: undefined as Error | undefined,
    copyError: undefined as Error | undefined,
    readStatus: 206,

    client: {
      copyInS3: async (source: string, destination: string) => {
        const { copyError } = storage;
        storage.copyError = undefined;
        if (copyError) throw copyError;
        storage.publicTree.set(destination, source);
        return storage.cdn ? `${storage.cdn}/${destination}` : undefined;
      },
      deleteStoredObject: async (key: string) => {
        if (storage.deleteError) throw storage.deleteError;
        objects.delete(key);
      },
      getPresignedDownloadUrlForObjectKey: async (key: string) => {
        if (storage.downloadError) throw storage.downloadError;
        return `https://storage.test/${key}?signature=grant`;
      },
      getPresignedUploadUrl: async (
        key: string,
        folder: string,
        ...limits: unknown[]
      ) => {
        storage.grants.push([key, folder, ...limits]);
        return {
          publicUrl: `https://storage.test/public/${folder}/${key}`,
          s3Key: storage.signedKey
            ? storage.signedKey.value
            : `ingredients/${folder}/${key}`,
          uploadMethod: storage.uploadMethod,
          uploadUrl: 'https://storage.test/upload?signature=abc',
        };
      },
      uploadToExistingObject: async (
        key: string,
        folder: string,
        source: { url: string },
      ) => {
        if (storage.processError) throw storage.processError;
        storage.processed.push([key, folder, source.url]);
        const object = objects.get(key);
        if (!object) {
          throw Object.assign(new Error('Request failed'), {
            response: { data: {}, status: 404 },
          });
        }
        return object.facts;
      },
    } as unknown as FilesClientService,

    /** A signed download URL, read with a byte range. */
    fetch: async (url: string, init: { headers: { Range: string } }) => {
      const key = new URL(url).pathname.slice(1);
      const object = objects.get(key);
      if (!object) return new Response('', { status: 404 });
      const total = object.totalBytes;
      return new Response(
        init.headers.Range === 'bytes=0-0' ? 'x' : Buffer.from(object.head),
        {
          headers: total ? { 'content-range': `bytes 0-0/${total}` } : {},
          status: storage.readStatus,
        },
      );
    },
  };
  return storage;
}

/**
 * The upload service on the real ingredient, metadata and media document
 * services, on in-memory tables. Only object storage is a stand-in.
 */
function createUploads({ isAuthorizedMediaDeliveryEnabled = true } = {}) {
  const tables = createInMemoryTables({
    relations: {
      ingredient: {
        metadata: { from: 'metadataId', table: 'metadata', to: 'id' },
      },
    },
  });
  const database = {
    uploadedBytes: 0,
    /** Query names, such as `ingredient.update`, that the database refuses. */
    refused: [] as string[],
  };
  // The hosted upload ceiling is read with SQL, which the fake cannot run.
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      methods: {
        $queryRaw: async () => [{ bytes: database.uploadedBytes }],
      },
      onQuery: (query) => {
        if (database.refused.includes(query)) throw new Error('db down');
      },
    }) as object,
  );
  const errors: string[] = [];
  const logger = Object.assign(createMockLogger(), {
    error: (message: string) => {
      errors.push(message);
    },
  });
  const storage = createStorage();
  vi.stubGlobal('fetch', storage.fetch);

  const providers = new Map<unknown, unknown>();
  const moduleRef = {
    get: (token: unknown) => providers.get(token),
  } as unknown as ModuleRef;
  const ingredients = new IngredientsService(prisma, logger, moduleRef);
  const metadata = new MetadataService(prisma, logger);
  providers.set(IngredientsService, ingredients);
  providers.set(MetadataService, metadata);

  const service = new PresignedUploadService(
    storage.client,
    new SharedService(moduleRef),
    ingredients,
    metadata,
    logger,
    asConfigService({ isAuthorizedMediaDeliveryEnabled }),
  );

  const row = (id: string = UPLOAD): Row =>
    tables.table('ingredient').find((found) => found.id === id) ?? {};

  return {
    database,
    errors,
    service,
    storage,
    ingredients: () => tables.table('ingredient'),
    metadata: () => tables.table('metadata'),
    metadataOf: (id: string = UPLOAD): Row =>
      tables
        .table('metadata')
        .find((found) => found.id === row(id).metadataId) ?? {},
    row,
    /** An upload of the caller that is waiting to be confirmed. */
    pending: (values: Row = {}, object: Partial<StoredObject> | null = {}) => {
      const category = (values.category as string) ?? IngredientCategory.IMAGE;
      const folder =
        category === IngredientCategory.VIDEO
          ? 'videos'
          : category === IngredientCategory.AUDIO
            ? 'audios'
            : 'images';
      const described = tables.insert('metadata', { extension: 'PNG' });
      const inserted = tables.insert('ingredient', {
        brandId: BRAND,
        category,
        id: UPLOAD,
        metadataId: described.id,
        mimeType: 'image/png',
        organizationId: ORG,
        s3Key: `ingredients/${folder}/${UPLOAD}`,
        status: IngredientStatus.PROCESSING,
        userId: USER_ID,
        ...values,
      });
      if (object && typeof inserted.s3Key === 'string') {
        storage.objects.set(inserted.s3Key, {
          facts: { ...IMAGE_FACTS },
          head: PNG_HEAD,
          ...object,
        });
      }
      return inserted;
    },
  };
}

type Uploads = ReturnType<typeof createUploads>;

const hosted = () => vi.stubEnv('GENFEED_CLOUD', 'true');
const selfHosted = () => vi.stubEnv('GENFEED_CLOUD', 'false');

const grant = (
  uploads: Uploads,
  body: Partial<
    Parameters<PresignedUploadService['getPresignedUploadUrl']>[1]
  > = {},
  options?: PresignedUploadOptions,
) =>
  uploads.service.getPresignedUploadUrl(
    user,
    { contentType: 'image/jpeg', filename: 'photo.jpg', ...body },
    options,
  );

const confirm = (uploads: Uploads, options?: PresignedUploadOptions) =>
  uploads.service.confirmUpload(user, UPLOAD, options);

describe('PresignedUploadService', () => {
  beforeEach(() => {
    hosted();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe('asking for an upload URL', () => {
    it('records a pending upload for the caller and signs a grant for it', async () => {
      const uploads = createUploads();

      const result = await grant(uploads, {
        category: IngredientCategory.IMAGE,
        sizeBytes: 2048,
      });

      const [[key, ...limits]] = uploads.storage.grants;
      expect(key).toMatch(/^[0-9a-f-]{36}$/);
      expect(limits).toEqual(['images', 'image/jpeg', 50 * MEGABYTE, 2048]);
      expect(result).toEqual({
        expiresIn: DIRECT_UPLOAD_WINDOW_SECONDS,
        id: uploads.ingredients()[0].id,
        publicUrl: `https://storage.test/public/images/${key}`,
        s3Key: `ingredients/images/${key}`,
        uploadMethod: 'PUT',
        uploadUrl: 'https://storage.test/upload?signature=abc',
      });
      expect(uploads.row(result.id)).toMatchObject({
        brandId: BRAND,
        category: IngredientCategory.IMAGE,
        mimeType: 'image/jpeg',
        organizationId: ORG,
        origin: IngredientOrigin.UPLOADED,
        s3Key: `ingredients/images/${key}`,
        scope: AssetScope.BRAND,
        status: IngredientStatus.PROCESSING,
        userId: USER_ID,
      });
      expect(uploads.metadataOf(result.id)).toMatchObject({
        extension: 'JPEG',
        label: 'photo.jpg',
      });
    });

    it.each([
      ['a self-hosted install', selfHosted, true],
      ['hosted media without signed delivery', hosted, false],
    ])('names the object after the record on %s', async (_, deploy, signed) => {
      deploy();
      const uploads = createUploads({
        isAuthorizedMediaDeliveryEnabled: signed,
      });

      const result = await grant(uploads);

      expect(result.s3Key).toBe(`ingredients/images/${result.id}`);
    });

    it('passes on the upload method the files service asks for', async () => {
      const uploads = createUploads();
      uploads.storage.uploadMethod = 'POST_JSON';

      await expect(grant(uploads)).resolves.toMatchObject({
        uploadMethod: 'POST_JSON',
      });
    });

    it('gives no grant when the storage key cannot be saved', async () => {
      const uploads = createUploads();
      uploads.database.refused.push('ingredient.update');

      await expect(grant(uploads)).rejects.toThrow('db down');
    });

    it.each(['', '   ', undefined])(
      'refuses a files service answer without a storage key (%j)',
      async (value) => {
        const uploads = createUploads();
        uploads.storage.signedKey = { value };

        await expect(grant(uploads)).rejects.toMatchObject({
          message: 'Files service returned no storage key',
          status: HttpStatus.BAD_GATEWAY,
        });
        expect(uploads.ingredients()[0].s3Key).toBeUndefined();
      },
    );

    it('caps a video at the video limit', async () => {
      const uploads = createUploads();

      await grant(uploads, {
        category: IngredientCategory.VIDEO,
        contentType: 'video/mp4',
        filename: 'clip.mp4',
      });

      expect(uploads.storage.grants[0].slice(1)).toEqual([
        'videos',
        'video/mp4',
        100 * MEGABYTE,
        undefined,
      ]);
    });

    it.each([
      ['INGREDIENT', 'image/jpeg', 'IMAGE', 'images', 'JPEG', 50],
      ['INGREDIENT', 'image/gif', 'GIF', 'gifs', 'GIF', 50],
      ['INGREDIENT', 'video/mp4', 'VIDEO', 'videos', 'MP4', 100],
      ['INGREDIENT', 'audio/mpeg', 'MUSIC', 'musics', 'MP3', 50],
      ['VOICE', 'audio/mpeg', 'VOICE', 'voices', 'MP3', 50],
    ] as const)(
      'stores %s %s as %s in %s',
      async (requested, contentType, stored, folder, extension, cap) => {
        const uploads = createUploads();

        const result = await grant(uploads, {
          category: IngredientCategory[requested],
          contentType,
          filename: 'upload.bin',
          sizeBytes: 2048,
        });

        expect(uploads.row(result.id).category).toBe(stored);
        expect(uploads.metadataOf(result.id).extension).toBe(extension);
        expect(uploads.storage.grants[0].slice(1)).toEqual([
          folder,
          contentType,
          cap * MEGABYTE,
          2048,
        ]);
      },
    );

    it('falls back to JPEG for a name without an extension', async () => {
      const uploads = createUploads();

      const result = await grant(uploads, { filename: 'noextension' });

      expect(uploads.metadataOf(result.id).extension).toBe('JPEG');
    });

    const refusedLeavesNothing = (uploads: Uploads) => {
      expect(uploads.ingredients()).toEqual([]);
      expect(uploads.metadata()).toEqual([]);
      expect(uploads.storage.grants).toEqual([]);
    };

    it.each([
      ['application/pdf', IngredientCategory.IMAGE],
      ['application/octet-stream', IngredientCategory.IMAGE],
      ['text/html', IngredientCategory.IMAGE],
      ['image/svg+xml', IngredientCategory.IMAGE],
      ['image/png', IngredientCategory.VIDEO],
      ['video/mp4', IngredientCategory.MUSIC],
      ['', IngredientCategory.IMAGE],
    ])('refuses %j as %s', async (contentType, category) => {
      const uploads = createUploads();

      await expect(
        grant(uploads, { category, contentType, sizeBytes: 1024 }),
      ).rejects.toMatchObject({ status: HttpStatus.UNSUPPORTED_MEDIA_TYPE });
      refusedLeavesNothing(uploads);
    });

    it.each([IngredientCategory.TEXT, IngredientCategory.INGREDIENT])(
      'refuses a text file as %s',
      async (category) => {
        const uploads = createUploads();

        await expect(
          grant(uploads, { category, contentType: 'text/plain' }),
        ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
        refusedLeavesNothing(uploads);
      },
    );

    it('refuses a file declared over the limit', async () => {
      const uploads = createUploads();

      await expect(
        grant(uploads, { sizeBytes: 51 * MEGABYTE }),
      ).rejects.toMatchObject({ status: HttpStatus.PAYLOAD_TOO_LARGE });
      refusedLeavesNothing(uploads);
    });

    it('lets a trusted caller raise the limit', async () => {
      const uploads = createUploads();

      await grant(
        uploads,
        {
          category: IngredientCategory.VIDEO,
          contentType: 'video/mp4',
          sizeBytes: 2 * GIGABYTE,
        },
        { maxBytes: 10 * GIGABYTE },
      );

      expect(uploads.storage.grants[0].slice(3)).toEqual([
        10 * GIGABYTE,
        2 * GIGABYTE,
      ]);
    });

    it('refuses a new upload once a hosted organization is at its storage ceiling', async () => {
      const uploads = createUploads();
      uploads.database.uploadedBytes = UPLOADED_STORAGE_QUOTA_BYTES;

      await expect(grant(uploads)).rejects.toMatchObject({
        status: HttpStatus.PAYLOAD_TOO_LARGE,
      });
      refusedLeavesNothing(uploads);
    });
  });

  describe('confirming an upload', () => {
    it('reads the stored object and marks the upload ready with its dimensions', async () => {
      const uploads = createUploads();
      const s3Key = 'ingredients/images/unrelated-random-token';
      uploads.pending(
        { s3Key },
        { facts: { ...IMAGE_FACTS, thumbnailKey: `${s3Key}-thumb.webp` } },
      );

      const result = await confirm(uploads);

      expect(uploads.storage.processed).toEqual([
        [s3Key, 'images', `https://storage.test/${s3Key}?signature=grant`],
      ]);
      expect(result.status).toBe(IngredientStatus.UPLOADED);
      expect(uploads.row()).toMatchObject({
        s3Key,
        status: IngredientStatus.UPLOADED,
        thumbnailKey: `${s3Key}-thumb.webp`,
      });
      expect(uploads.metadataOf()).toMatchObject(IMAGE_FACTS);
    });

    it('keeps the stored key when reprocessing names another one', async () => {
      const uploads = createUploads();
      uploads.pending(
        {},
        { facts: { ...IMAGE_FACTS, s3Key: 'ingredients/images/other' } },
      );

      await confirm(uploads);

      expect(uploads.row().s3Key).toBe(`ingredients/images/${UPLOAD}`);
    });

    it('reads a video from the videos folder', async () => {
      const uploads = createUploads();
      uploads.pending({ category: IngredientCategory.VIDEO });

      await confirm(uploads);

      expect(uploads.storage.processed[0]).toMatchObject({
        0: `ingredients/videos/${UPLOAD}`,
        1: 'videos',
      });
      expect(uploads.row().status).toBe(IngredientStatus.UPLOADED);
    });

    it.each([
      ['of another organization', { organizationId: OTHER_ORG }],
      ['of another member', { userId: OTHER_USER }],
      ['that is already in the Library', { status: IngredientStatus.UPLOADED }],
      ['that was deleted', { isDeleted: true }],
      ['that does not exist', { id: testId('ingredient', 2) }],
    ])('finds no pending upload %s', async (_, values) => {
      const uploads = createUploads();
      const before = { ...uploads.pending(values) };

      await expect(confirm(uploads)).rejects.toMatchObject({
        response: {
          detail: 'No pending upload found with this ID',
          title: 'Upload not found',
        },
        status: HttpStatus.NOT_FOUND,
      });
      expect(uploads.ingredients()).toEqual([before]);
      expect(uploads.storage.processed).toEqual([]);
    });

    it.each([
      ['no storage key', undefined],
      ['a key of another folder', `ingredients/videos/${UPLOAD}`],
      ['a key that is only the folder', 'ingredients/images/'],
    ])('fails an upload with %s without reading storage', async (_, s3Key) => {
      const uploads = createUploads();
      uploads.pending({ s3Key });

      await expect(confirm(uploads)).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
      });
      expect(uploads.row().status).toBe(IngredientStatus.FAILED);
      expect(uploads.storage.processed).toEqual([]);
    });

    const expectRejected = async (
      uploads: Uploads,
      status: HttpStatus = HttpStatus.UNPROCESSABLE_ENTITY,
    ) => {
      await expect(confirm(uploads)).rejects.toMatchObject({ status });
      expect(uploads.row().status).toBe(IngredientStatus.FAILED);
      expect([...uploads.storage.objects.keys()]).toEqual([]);
      expect(uploads.metadataOf().width).toBeUndefined();
      expect(uploads.metadataOf().duration).toBeUndefined();
    };

    it.each(['downloadError', 'processError'] as const)(
      'fails the upload, deletes the object and logs it on a %s',
      async (stage) => {
        const uploads = createUploads();
        uploads.pending();
        uploads.storage[stage] = new Error('unreadable');

        await expectRejected(uploads);
        expect(uploads.errors).toEqual([
          expect.stringContaining('failed to extract metadata'),
        ]);
      },
    );

    it.each([
      ['a 404', {}],
      [
        'a 400 that names the missing object',
        {
          response: {
            data: {
              message:
                'Failed to download file from URL: Request failed with status code 404',
            },
            status: 400,
          },
        },
      ],
    ])('asks for a new upload when storage answers %s', async (_, upstream) => {
      const uploads = createUploads();
      uploads.pending({}, null);
      if ('response' in upstream) {
        uploads.storage.processError = Object.assign(
          new Error('Request failed'),
          upstream,
        );
      }

      await expect(confirm(uploads)).rejects.toMatchObject({
        response: { detail: expect.stringContaining('Upload it again') },
        status: HttpStatus.NOT_FOUND,
      });
      expect(uploads.row().status).toBe(IngredientStatus.FAILED);
      expect(uploads.errors).toEqual([]);
    });

    it.each([
      ['no metadata at all', IngredientCategory.IMAGE, undefined],
      [
        'zero dimensions',
        IngredientCategory.IMAGE,
        { height: 0, size: 10, width: 0 },
      ],
      ['no height', IngredientCategory.VIDEO, { size: 10, width: 640 }],
      ['no metadata at all', IngredientCategory.AUDIO, undefined],
      [
        'no audio stream',
        IngredientCategory.AUDIO,
        { duration: 5, hasAudio: false, size: 10 },
      ],
    ])('rejects a file with %s (%s)', async (_, category, facts) => {
      const uploads = createUploads();
      uploads.pending({ category }, { facts });

      await expectRejected(uploads);
    });

    it.each([
      ['with its length', 12.5],
      ['that has no container duration', 0],
    ])('accepts audio %s', async (_, duration) => {
      const uploads = createUploads();
      uploads.pending(
        { category: IngredientCategory.AUDIO },
        { facts: { duration, hasAudio: true, size: 1024 } },
      );

      await confirm(uploads);

      expect(uploads.row().status).toBe(IngredientStatus.UPLOADED);
      expect(uploads.metadataOf()).toMatchObject({ duration, hasAudio: true });
      expect(uploads.storage.objects.size).toBe(1);
    });

    it('rejects a file over the limit and deletes it with its thumbnail', async () => {
      const uploads = createUploads();
      const thumbnailKey = `ingredients/images/${UPLOAD}-thumb.webp`;
      uploads.storage.objects.set(thumbnailKey, { head: JPEG_HEAD });
      uploads.pending(
        {},
        { facts: { ...IMAGE_FACTS, size: 51 * MEGABYTE, thumbnailKey } },
      );

      await expectRejected(uploads, HttpStatus.PAYLOAD_TOO_LARGE);
    });

    it('accepts a large file under a limit a trusted caller raised', async () => {
      const uploads = createUploads();
      uploads.pending(
        { category: IngredientCategory.VIDEO },
        { facts: { ...IMAGE_FACTS, size: 500 * MEGABYTE } },
      );

      await confirm(uploads, { maxBytes: 10 * GIGABYTE });

      expect(uploads.row().status).toBe(IngredientStatus.UPLOADED);
    });

    it('still reports the unreadable file when storage cleanup fails', async () => {
      const uploads = createUploads();
      uploads.pending();
      uploads.storage.processError = new Error('corrupt');
      uploads.storage.deleteError = new Error('storage down');

      await expect(confirm(uploads)).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
      });
      expect(uploads.row().status).toBe(IngredientStatus.FAILED);
    });

    it('still deletes the object when the upload cannot be marked failed', async () => {
      const uploads = createUploads();
      uploads.pending();
      uploads.storage.processError = new Error('corrupt');
      uploads.database.refused.push('ingredient.update');

      await expect(confirm(uploads)).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
      });
      expect(uploads.storage.objects.size).toBe(0);
    });
  });

  describe('registering a video that is already stored', () => {
    const s3Key = 'ingredients/videos/visitor-upload';
    const input = {
      brandId: BRAND,
      contentType: 'video/quicktime',
      label: 'source.mov',
      s3Key,
    };

    const stored = (totalBytes: number | undefined = 50 * MEGABYTE) => {
      const uploads = createUploads();
      uploads.storage.objects.set(s3Key, { head: PNG_HEAD, totalBytes });
      return uploads;
    };

    it('records it as an upload with its real size', async () => {
      const uploads = stored();

      const video = await uploads.service.registerStoredVideo(user, input);

      expect(video).toMatchObject({
        mimeType: 'video/quicktime',
        s3Key,
        status: IngredientStatus.UPLOADED,
      });
      expect(uploads.row(video.id)).toMatchObject({
        brandId: BRAND,
        category: IngredientCategory.VIDEO,
        organizationId: ORG,
        origin: IngredientOrigin.UPLOADED,
        userId: USER_ID,
      });
      expect(uploads.metadataOf(video.id)).toMatchObject({
        extension: 'MOV',
        size: 50 * MEGABYTE,
      });
    });

    it('does not file a video without a brand under the current brand', async () => {
      const uploads = stored();

      const video = await uploads.service.registerStoredVideo(
        { ...user, brandId: CURRENT_BRAND },
        { ...input, brandId: undefined },
      );

      expect(uploads.row(video.id).brandId).toBeUndefined();
    });

    it('writes nothing and keeps the file at the storage ceiling', async () => {
      const uploads = stored();
      uploads.database.uploadedBytes = UPLOADED_STORAGE_QUOTA_BYTES;

      await expect(
        uploads.service.registerStoredVideo(user, input),
      ).rejects.toMatchObject({ status: HttpStatus.PAYLOAD_TOO_LARGE });
      expect(uploads.ingredients()).toEqual([]);
      expect(uploads.storage.objects.has(s3Key)).toBe(true);
    });

    it('refuses a file whose size is unknown before creating a record', async () => {
      const uploads = createUploads();
      uploads.storage.objects.set(s3Key, { head: PNG_HEAD });

      await expect(
        uploads.service.registerStoredVideo(user, input),
      ).rejects.toThrow('size of the stored file');
      expect(uploads.ingredients()).toEqual([]);
    });

    it('never deletes the stored file when the record cannot be saved', async () => {
      const uploads = stored();
      uploads.database.refused.push('ingredient.update');

      await expect(
        uploads.service.registerStoredVideo(user, input),
      ).rejects.toThrow('db down');
      expect(uploads.storage.objects.has(s3Key)).toBe(true);
    });
  });

  describe('publishing an article image', () => {
    const publish = (uploads: Uploads, options?: PresignedUploadOptions) =>
      uploads.service.confirmPublicImageUpload(user, UPLOAD, options);
    const publicKey = `assets/articles/${ORG}/${UPLOAD}`;

    it.each([
      ['image/png', PNG_HEAD, 'png'],
      ['image/jpeg', JPEG_HEAD, 'jpg'],
    ])('copies a %s upload to a permanent public path', async (...image) => {
      const [mimeType, head, extension] = image;
      const uploads = createUploads();
      uploads.pending({ mimeType }, { head });

      const result = await publish(uploads);

      expect(result.publicUrl).toBe(
        `https://cdn.genfeed.ai/${publicKey}.${extension}`,
      );
      expect(result.ingredient.status).toBe(IngredientStatus.UPLOADED);
      expect([...uploads.storage.publicTree]).toEqual([
        [`${publicKey}.${extension}`, `ingredients/images/${UPLOAD}`],
      ]);
    });

    it('returns the URL of whatever CDN the files service uses', async () => {
      const uploads = createUploads();
      uploads.pending();
      uploads.storage.cdn = 'https://cdn.staging.example';

      await expect(publish(uploads)).resolves.toMatchObject({
        publicUrl: `https://cdn.staging.example/${publicKey}.png`,
      });
    });

    it.each([
      [
        'a video',
        { category: IngredientCategory.VIDEO, mimeType: 'video/mp4' },
      ],
      ['an SVG', { mimeType: 'image/svg+xml' }],
      [
        'a video declared as a PNG',
        { category: IngredientCategory.VIDEO, mimeType: 'image/png' },
      ],
    ])('publishes nothing for %s and leaves it pending', async (_, values) => {
      const uploads = createUploads();
      uploads.pending(values);

      await expect(publish(uploads)).rejects.toMatchObject({
        response: { title: 'Image type not allowed' },
        status: HttpStatus.UNPROCESSABLE_ENTITY,
      });
      expect(uploads.storage.publicTree.size).toBe(0);
      expect(uploads.row().status).toBe(IngredientStatus.PROCESSING);
    });

    it.each([
      ['an SVG named PNG', SVG_HEAD, 206],
      ['a JPEG named PNG', JPEG_HEAD, 206],
      ['a file storage will not hand out', PNG_HEAD, 403],
    ])('publishes nothing for %s', async (_, head, readStatus) => {
      const uploads = createUploads();
      uploads.pending({}, { head });
      uploads.storage.readStatus = readStatus;

      await expect(publish(uploads)).rejects.toMatchObject({
        response: { title: 'Image type mismatch' },
      });
      expect(uploads.storage.publicTree.size).toBe(0);
      expect(uploads.row().status).toBe(IngredientStatus.FAILED);
      expect(uploads.storage.objects.size).toBe(0);
    });

    it.each([
      ['of another organization', { organizationId: OTHER_ORG }],
      ['of another member', { userId: OTHER_USER }],
      ['already in the Library', { status: IngredientStatus.UPLOADED }],
    ])('publishes nothing for an asset %s', async (_, values) => {
      const uploads = createUploads();
      uploads.pending(values);

      await expect(publish(uploads)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
      });
      expect(uploads.storage.publicTree.size).toBe(0);
    });

    it('keeps the public size limit even for a caller that raises it', async () => {
      const uploads = createUploads();
      uploads.pending({}, { facts: { ...IMAGE_FACTS, size: 6 * MEGABYTE } });

      await expect(
        publish(uploads, { maxBytes: 10 * GIGABYTE }),
      ).rejects.toMatchObject({ status: HttpStatus.PAYLOAD_TOO_LARGE });
      expect(uploads.storage.publicTree.size).toBe(0);
    });

    it('publishes nothing when the file cannot be read as an image', async () => {
      const uploads = createUploads();
      uploads.pending();
      uploads.storage.processError = new Error('not an image');

      await expect(publish(uploads)).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
      });
      expect(uploads.storage.publicTree.size).toBe(0);
    });

    it('lets a failed copy be repeated instead of stranding the asset', async () => {
      const uploads = createUploads();
      uploads.pending();
      uploads.storage.copyError = new Error('files service timeout');

      await expect(publish(uploads)).rejects.toThrow('files service timeout');
      expect(uploads.row().status).toBe(IngredientStatus.PROCESSING);

      await expect(publish(uploads)).resolves.toMatchObject({
        publicUrl: `https://cdn.genfeed.ai/${publicKey}.png`,
      });
    });

    it('reports a copy that came back without a public URL', async () => {
      const uploads = createUploads();
      uploads.pending();
      uploads.storage.cdn = '';

      await expect(publish(uploads)).rejects.toMatchObject({
        status: HttpStatus.BAD_GATEWAY,
      });
    });

    it('refuses on a self-hosted install, which has no public CDN', async () => {
      selfHosted();
      const uploads = createUploads();
      uploads.pending();

      await expect(publish(uploads)).rejects.toMatchObject({
        response: { title: 'Public images unavailable' },
      });
      expect(uploads.storage.publicTree.size).toBe(0);
      expect(uploads.row().status).toBe(IngredientStatus.PROCESSING);
    });
  });
});
