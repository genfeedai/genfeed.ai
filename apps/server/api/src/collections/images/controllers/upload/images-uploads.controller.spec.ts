import { existsSync, mkdirSync, type ReadStream, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ImagesUploadsController } from '@api/collections/images/controllers/upload/images-uploads.controller';
import {
  createMediaBillingWorld,
  MEDIA_BRAND,
  MEDIA_ORG,
  MEDIA_USER,
  type MediaBillingWorld,
} from '@api/collections/images/services/media-billing.world.testing';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { SolanaService } from '@api/services/integrations/solana/solana.service';
import { PresignedUploadService } from '@api/services/uploads/presigned-upload.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
} from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { ValidationConfigService } from '@libs/config/services/validation.config';
import { BadRequestException } from '@nestjs/common';
import type { Request } from 'express';

const network = vi.hoisted(() => ({
  requests: [] as { url: string }[],
  response: undefined as Response | undefined,
}));

vi.unmock('@genfeedai/prisma');
// Without a canned response the real guard runs and refuses private hosts.
vi.mock('@libs/security/destination-guard', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@libs/security/destination-guard')>();
  return {
    ...actual,
    safeFetch: async (...args: Parameters<typeof actual.safeFetch>) => {
      network.requests.push({ url: String(args[0]) });
      return network.response ?? actual.safeFetch(...args);
    },
  };
});

const TEMP_ROOT = path.join(tmpdir(), 'genfeed-image-uploads');
const ELSEWHERE_ORG = '77777777-7777-4777-8777-777777777777';

const request = {
  originalUrl: '/api/images/upload',
  params: {},
  query: {},
} as unknown as Request;

describe('ImagesUploadsController', () => {
  let world: MediaBillingWorld;
  let controller: ImagesUploadsController;
  /** Everything asked of file storage, in order. */
  let storage: Row[];
  /** What storage answers after it took a file. */
  let stored: Row;
  /** Why storage takes no file, when it is down. */
  let outage: Error | undefined;
  let uploadMethod: 'POST_JSON' | 'PUT';
  let settings: Record<string, string>;
  let nft: { image: string; name?: string };

  beforeEach(() => {
    network.requests.length = 0;
    network.response = undefined;
    storage = [];
    stored = {};
    outage = undefined;
    uploadMethod = 'PUT';
    settings = {};
    nft = {
      image: 'https://cdn.example.com/nft.png?signature=valid',
      name: 'Cool NFT',
    };
    world = createMediaBillingWorld();

    const config = asConfigService({
      get: (key: string) => settings[key],
      isAuthorizedMediaDeliveryEnabled: false,
    });
    const files = {
      getPresignedDownloadUrlForObjectKey: async (key: string) =>
        `https://storage.test/${key}?grant`,
      getPresignedUploadUrl: async (
        key: string,
        folder: string,
        contentType: string,
      ) => {
        const s3Key = `ingredients/${folder}/${key}`;
        storage.push({ contentType, operation: 'presign', s3Key });
        return {
          publicUrl: `https://cdn.test/${s3Key}`,
          s3Key,
          uploadMethod,
          uploadUrl: `https://uploads.test/${s3Key}`,
        };
      },
      putStreamToUrl: async (
        url: string,
        data: Buffer,
        contentType: string,
      ) => {
        storage.push({
          bytes: data.length,
          contentType,
          operation: 'put',
          url,
        });
      },
      uploadStreamToS3: async (
        key: string,
        folder: string,
        upload: {
          contentType: string;
          data: Buffer | ReadStream;
          filename: string;
        },
      ) => {
        if (outage) throw outage;
        // A disk stream has to be read while the temp file still exists.
        const chunks: Buffer[] = [];
        if (Buffer.isBuffer(upload.data)) chunks.push(upload.data);
        else for await (const chunk of upload.data) chunks.push(chunk);
        storage.push({
          content: Buffer.concat(chunks).toString().slice(0, 8),
          contentType: upload.contentType,
          filename: upload.filename,
          folder,
          key,
          operation: 'stream',
        });
        return stored;
      },
      uploadToExistingObject: async (
        s3Key: string,
        folder: string,
        source: Row,
      ) => {
        storage.push({ folder, operation: 'process', s3Key, source });
        return stored;
      },
      uploadToS3: async (key: string, folder: string, source: Row) => {
        if (outage) throw outage;
        storage.push({ folder, key, operation: 'upload', source });
        return stored;
      },
    } as unknown as FilesClientService;

    controller = new ImagesUploadsController(
      files,
      world.logger,
      new PresignedUploadService(
        files,
        world.shared,
        world.ingredients,
        world.metadata,
        world.logger,
        config,
      ),
      world.shared,
      { getNft: async () => nft } as unknown as SolanaService,
      new ValidationConfigService(config),
      world.publisher,
      world.ingredients,
    );
  });

  const file = (
    mimetype: string,
    originalname: string,
    extra: Partial<Express.Multer.File> = {},
  ) =>
    ({
      buffer: Buffer.from('test'),
      mimetype,
      originalname,
      size: 1024,
      ...extra,
    }) as Express.Multer.File;

  const upload = (
    uploaded: Express.Multer.File | undefined,
    category = IngredientCategory.IMAGE,
  ) =>
    controller.upload(request, world.user, uploaded as Express.Multer.File, {
      category,
    });

  const onlyIngredient = () => {
    const rows = world.rows('ingredient');
    expect(rows).toHaveLength(1);
    return rows[0];
  };

  describe('file upload', () => {
    it('records the upload for the caller and streams it to the image folder', async () => {
      const result = await upload(file('image/jpeg', 'test.jpg'));

      const row = onlyIngredient();
      expect(row).toMatchObject({
        brandId: MEDIA_BRAND,
        category: IngredientCategory.IMAGE,
        organizationId: MEDIA_ORG,
        origin: IngredientOrigin.UPLOADED,
        status: IngredientStatus.UPLOADED,
        userId: MEDIA_USER,
      });
      expect(storage).toEqual([
        {
          content: 'test',
          contentType: 'image/jpeg',
          filename: 'test.jpg',
          folder: 'images',
          key: row.id,
          operation: 'stream',
        },
      ]);
      expect(result).toMatchObject({ data: { id: row.id } });
    });

    it('streams a file from disk, saves the stored keys and removes the temp file', async () => {
      const directory = path.join(TEMP_ROOT, 'nested');
      mkdirSync(directory, { recursive: true });
      const filePath = path.join(directory, `spec-${process.pid}.jpg`);
      writeFileSync(filePath, 'bytes');
      stored = {
        s3Key: 'ingredients/images/stored',
        thumbnailKey: 'ingredients/images/stored-thumb.webp',
      };

      await upload(
        file('image/jpeg', 'test.jpg', { buffer: undefined, path: filePath }),
      );

      expect(storage).toMatchObject([
        { content: 'bytes', operation: 'stream' },
      ]);
      expect(onlyIngredient()).toMatchObject(stored);
      expect(existsSync(filePath)).toBe(false);
    });

    it('marks the upload failed when storage does not take the file', async () => {
      outage = new Error('Storage is down');

      await expect(upload(file('image/jpeg', 'test.jpg'))).rejects.toBe(outage);

      expect(onlyIngredient().status).toBe(IngredientStatus.FAILED);
    });

    it.each([
      '/etc/passwd.jpg',
      path.join(TEMP_ROOT, 'nested\\outside.jpg'),
      path.join(TEMP_ROOT, 'nested', '%2e%2e', 'outside.jpg'),
      path.join(TEMP_ROOT, 'nested', '%252e%252e', 'outside.jpg'),
    ])('sends nothing to storage for the unsafe path %s', async (filePath) => {
      await expect(
        upload(file('image/jpeg', 'test.jpg', { path: filePath })),
      ).rejects.toThrow(BadRequestException);

      expect(storage).toEqual([]);
    });

    it('sends large media straight to storage and then has it processed', async () => {
      stored = { s3Key: 'ingredients/videos/processed' };

      await upload(
        file('video/mp4', 'large.mp4', {
          buffer: Buffer.alloc(2 * 1024 * 1024),
          size: 2 * 1024 * 1024,
        }),
        IngredientCategory.VIDEO,
      );

      const row = onlyIngredient();
      const s3Key = `ingredients/videos/${row.id}`;
      expect(storage).toEqual([
        { contentType: 'video/mp4', operation: 'presign', s3Key },
        {
          bytes: 2 * 1024 * 1024,
          contentType: 'video/mp4',
          operation: 'put',
          url: `https://uploads.test/${s3Key}`,
        },
        {
          folder: 'videos',
          operation: 'process',
          s3Key,
          source: { type: 'url', url: `https://storage.test/${s3Key}?grant` },
        },
      ]);
      expect(row.s3Key).toBe('ingredients/videos/processed');
    });

    it('streams large media through the files service when storage takes no direct put', async () => {
      uploadMethod = 'POST_JSON';

      await upload(
        file('video/mp4', 'large.mp4', { size: 2 * 1024 * 1024 }),
        IngredientCategory.VIDEO,
      );

      expect(storage.map((entry) => entry.operation)).toEqual([
        'presign',
        'stream',
      ]);
    });

    // A raw `${category}s` once stored videos under `VIDEOs/`.
    it('names the storage folder in lower case', async () => {
      await upload(file('video/mp4', 'test.mp4'), IngredientCategory.VIDEO);

      expect(storage).toMatchObject([{ folder: 'videos' }]);
    });

    it.each([
      ['no file', undefined],
      ['a type that is not an image', file('text/html', 'page.jpg')],
      ['an extension that is not an image', file('image/jpeg', 'page.html')],
    ])('records and stores nothing for %s', async (_case, uploaded) => {
      await expect(upload(uploaded)).rejects.toThrow();

      expect(world.rows('ingredient')).toEqual([]);
      expect(storage).toEqual([]);
    });
  });

  describe('NFT upload', () => {
    const uploadNft = () =>
      controller.uploadNFT(request, world.user, { address: 'nft-address' });

    const answer = (
      body: string | Uint8Array<ArrayBuffer>,
      contentType?: string,
    ) => {
      network.response = new Response(body, {
        headers: contentType ? { 'content-type': contentType } : {},
      });
    };

    it('stores the downloaded image under the NFT name and saves its key', async () => {
      answer('image-data', 'image/png');
      stored = { s3Key: 'ingredients/images/nft' };

      const result = await uploadNft();

      const row = onlyIngredient();
      expect(network.requests).toEqual([{ url: nft.image }]);
      expect(world.rows('metadata')).toMatchObject([
        { extension: 'PNG', label: 'Cool NFT' },
      ]);
      expect(storage).toEqual([
        {
          folder: 'images',
          key: row.id,
          operation: 'upload',
          source: {
            contentType: 'image/png',
            data: Buffer.from('image-data'),
            type: 'buffer',
          },
        },
      ]);
      expect(row.s3Key).toBe('ingredients/images/nft');
      expect(result).toMatchObject({ data: { id: row.id } });
    });

    it('marks the upload failed when storage does not take the image', async () => {
      answer('image-data', 'image/png');
      outage = new Error('Storage is down');

      await expect(uploadNft()).rejects.toBe(outage);

      expect(onlyIngredient().status).toBe(IngredientStatus.FAILED);
    });

    it('falls back to JPEG and the address when the NFT names neither', async () => {
      nft = { image: 'https://cdn.example.com/image' };
      answer(new Uint8Array([1]));

      await uploadNft();

      expect(world.rows('metadata')).toMatchObject([
        { extension: 'JPEG', label: 'nft-address' },
      ]);
      expect(storage).toMatchObject([
        { source: { contentType: 'image/jpeg', data: Buffer.from([1]) } },
      ]);
      expect(onlyIngredient().s3Key).toBeUndefined();
    });

    it('records nothing for an image address on a private network', async () => {
      nft = { image: 'http://169.254.169.254/latest/meta-data' };

      await expect(uploadNft()).rejects.toThrow();

      expect(world.rows('ingredient')).toEqual([]);
      expect(storage).toEqual([]);
    });

    it('records nothing when the address does not serve an image', async () => {
      answer('{}', 'application/json');

      await expect(uploadNft()).rejects.toThrow(BadRequestException);

      expect(world.rows('ingredient')).toEqual([]);
      expect(storage).toEqual([]);
    });

    it('holds the download to the configured upload maximum', async () => {
      settings.VALIDATION_MAX_FILE_SIZE = '3';
      answer('four', 'image/png');

      await expect(uploadNft()).rejects.toThrow(/size|limit/i);

      expect(world.rows('ingredient')).toEqual([]);
      expect(storage).toEqual([]);
    });
  });

  describe('direct upload', () => {
    const body = {
      category: IngredientCategory.IMAGE,
      contentType: 'image/jpeg',
      filename: 'test.jpg',
      sizeBytes: 2048,
    };

    it('records a pending upload and grants an upload address for it', async () => {
      const result = await controller.generatePresignedUrl(
        request,
        world.user,
        body,
      );

      const row = onlyIngredient();
      const s3Key = `ingredients/images/${row.id}`;
      expect(row).toMatchObject({
        mimeType: 'image/jpeg',
        organizationId: MEDIA_ORG,
        s3Key,
        status: IngredientStatus.PROCESSING,
        userId: MEDIA_USER,
      });
      expect(result).toMatchObject({
        data: { attributes: { uploadUrl: `https://uploads.test/${s3Key}` } },
      });
    });

    it.each([IngredientCategory.VIDEO, IngredientCategory.MUSIC])(
      'refuses a %s upload on the image route',
      async (category) => {
        await expect(
          controller.generatePresignedUrl(request, world.user, {
            ...body,
            category,
          }),
        ).rejects.toThrow('This route only accepts image uploads');

        expect(world.rows('ingredient')).toEqual([]);
        expect(storage).toEqual([]);
      },
    );

    it('marks the upload complete and tells the uploader', async () => {
      await controller.generatePresignedUrl(request, world.user, body);
      const { id } = onlyIngredient();
      stored = { height: 20, width: 10 };

      await controller.confirmUpload(request, world.user, String(id));

      expect(onlyIngredient().status).toBe(IngredientStatus.UPLOADED);
      expect(world.rows('metadata')).toMatchObject([{ height: 20, width: 10 }]);
      expect(world.published).toMatchObject([{ data: { userId: MEDIA_USER } }]);
    });

    it('does not complete an upload that another organization started', async () => {
      await controller.generatePresignedUrl(request, world.user, body);
      const { id } = onlyIngredient();
      storage.length = 0;

      await expect(
        controller.confirmUpload(
          request,
          { ...world.user, organizationId: ELSEWHERE_ORG },
          String(id),
        ),
      ).rejects.toMatchObject({ status: 404 });

      expect(onlyIngredient().status).toBe(IngredientStatus.PROCESSING);
      expect(storage).toEqual([]);
      expect(world.published).toEqual([]);
    });
  });
});
