import { ConfigService } from '@files/config/config.service';
import { FilesProcessingController } from '@files/controllers/files-processing.controller';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { FilesService } from '@files/services/files/files.service';
import { ImagesSplitService } from '@files/services/images/images-split.service';
import { VideoThumbnailService } from '@files/services/thumbnails/video-thumbnail.service';
import { UploadService } from '@files/services/upload/upload.service';
import type { StorageProvider } from '@genfeedai/storage';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpException, HttpStatus } from '@nestjs/common';
import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const downloadPublicMedia = vi.hoisted(() => vi.fn());

vi.mock('@files/services/audio-overlay/media-download', () => ({
  downloadPublicMedia,
  downloadPublicMediaToFile: vi.fn(),
}));

async function createContactSheetBuffer(
  width: number,
  height: number,
): Promise<Buffer> {
  return sharp({
    create: {
      background: { b: 200, g: 120, r: 40 },
      channels: 3,
      height,
      width,
    },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
}

describe('FilesProcessingController direct-to-S3 split-image', () => {
  let controller: FilesProcessingController;
  let storage: {
    delete: ReturnType<typeof vi.fn>;
    getUrl: ReturnType<typeof vi.fn>;
    upload: ReturnType<typeof vi.fn>;
  };
  let uploadService: { uploadToS3: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.clearAllMocks();

    const logger = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    } as unknown as LoggerService;

    storage = {
      delete: vi.fn().mockResolvedValue(undefined),
      getUrl: vi.fn((key: string) => `https://cdn.genfeed.ai/${key}`),
      upload: vi.fn(async (_buf: Buffer, key: string) => key),
    };
    uploadService = { uploadToS3: vi.fn() };

    controller = new FilesProcessingController(
      {} as ConfigService,
      {} as FFmpegService,
      {} as FilesService,
      new ImagesSplitService(logger),
      logger,
      uploadService as unknown as UploadService,
      {} as VideoThumbnailService,
      storage as unknown as StorageProvider,
    );
  });

  it('crops a real contact sheet once and uploads JPEG frames directly to storage without base64 bounce-back or UploadService re-encoding', async () => {
    const sheetBuffer = await createContactSheetBuffer(400, 400);
    downloadPublicMedia.mockResolvedValueOnce(sheetBuffer);

    const uploadedBytes = new Map<string, Buffer>();
    storage.upload.mockImplementation(
      async (buf: Buffer, key: string, contentType?: string) => {
        expect(contentType).toBe('image/jpeg');
        uploadedBytes.set(key, buf);
        return key;
      },
    );

    const result = await controller.splitImage({
      borderInset: 10,
      gridCols: 2,
      gridRows: 2,
      imageUrl: 'https://cdn.genfeed.ai/ingredients/images/sheet.jpg',
      uploadKeys: ['k0.jpg', 'k1.jpg', 'k2.jpg', 'k3.jpg'],
      uploadToS3: true,
      uploadType: 'images',
    });

    expect(uploadService.uploadToS3).not.toHaveBeenCalled();
    expect(result.count).toBe(4);
    expect(result.gridRows).toBe(2);
    expect(result.gridCols).toBe(2);

    const frames = result.frames as Array<{
      col: number;
      height: number;
      index: number;
      row: number;
      s3Key: string;
      size: number;
      url: string;
      width: number;
    }>;
    expect(frames).toHaveLength(4);
    expect(
      frames.map(({ col, height, index, row, s3Key, url, width }) => ({
        col,
        height,
        index,
        row,
        s3Key,
        url,
        width,
      })),
    ).toEqual([
      {
        col: 0,
        height: 180,
        index: 0,
        row: 0,
        s3Key: 'ingredients/images/k0.jpg',
        url: 'https://cdn.genfeed.ai/ingredients/images/k0.jpg',
        width: 180,
      },
      {
        col: 1,
        height: 180,
        index: 1,
        row: 0,
        s3Key: 'ingredients/images/k1.jpg',
        url: 'https://cdn.genfeed.ai/ingredients/images/k1.jpg',
        width: 180,
      },
      {
        col: 0,
        height: 180,
        index: 2,
        row: 1,
        s3Key: 'ingredients/images/k2.jpg',
        url: 'https://cdn.genfeed.ai/ingredients/images/k2.jpg',
        width: 180,
      },
      {
        col: 1,
        height: 180,
        index: 3,
        row: 1,
        s3Key: 'ingredients/images/k3.jpg',
        url: 'https://cdn.genfeed.ai/ingredients/images/k3.jpg',
        width: 180,
      },
    ]);

    // Verify each uploaded buffer is a valid 180x180 JPEG matching reported size.
    for (const frame of frames) {
      const bytes = uploadedBytes.get(frame.s3Key);
      expect(bytes).toBeInstanceOf(Buffer);
      expect(bytes?.length).toBe(frame.size);
      const meta = await sharp(bytes).metadata();
      expect(meta.format).toBe('jpeg');
      expect(meta.width).toBe(180);
      expect(meta.height).toBe(180);
    }
  });

  it('rejects path-traversal uploadKeys before downloading the source image', async () => {
    await expect(
      controller.splitImage({
        gridCols: 2,
        gridRows: 2,
        imageUrl: 'https://cdn.genfeed.ai/ingredients/images/sheet.jpg',
        uploadKeys: ['ok-0.jpg', '../escape.jpg', 'ok-2.jpg', 'ok-3.jpg'],
        uploadToS3: true,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof HttpException &&
        err.getStatus() === HttpStatus.BAD_REQUEST,
    );
    expect(downloadPublicMedia).not.toHaveBeenCalled();
    expect(storage.upload).not.toHaveBeenCalled();
  });

  it('rejects uploadKeys whose length does not match gridRows * gridCols', async () => {
    await expect(
      controller.splitImage({
        gridCols: 2,
        gridRows: 2,
        imageUrl: 'https://cdn.genfeed.ai/ingredients/images/sheet.jpg',
        uploadKeys: ['only-one.jpg'],
        uploadToS3: true,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof HttpException &&
        err.getStatus() === HttpStatus.BAD_REQUEST,
    );
    expect(downloadPublicMedia).not.toHaveBeenCalled();
  });

  it('cleans up uploaded objects if a later frame fails to upload', async () => {
    const sheetBuffer = await createContactSheetBuffer(400, 600);
    downloadPublicMedia.mockResolvedValueOnce(sheetBuffer);

    let uploads = 0;
    storage.upload.mockImplementation(async (_buf: Buffer, key: string) => {
      uploads += 1;
      if (uploads === 5) {
        throw new Error('S3 transient failure');
      }
      return key;
    });

    await expect(
      controller.splitImage({
        gridCols: 2,
        gridRows: 3,
        imageUrl: 'https://cdn.genfeed.ai/ingredients/images/sheet.jpg',
        uploadKeys: [
          'f0.jpg',
          'f1.jpg',
          'f2.jpg',
          'f3.jpg',
          'f4.jpg',
          'f5.jpg',
        ],
        uploadToS3: true,
      }),
    ).rejects.toThrow('S3 transient failure');

    expect(storage.delete).toHaveBeenCalledWith('ingredients/images/f0.jpg');
    expect(storage.delete).toHaveBeenCalledWith('ingredients/images/f1.jpg');
    expect(storage.delete).toHaveBeenCalledWith('ingredients/images/f2.jpg');
    expect(storage.delete).toHaveBeenCalledWith('ingredients/images/f3.jpg');
  });

  it('preserves base64 response when uploadToS3 is omitted', async () => {
    const sheetBuffer = await createContactSheetBuffer(200, 200);
    downloadPublicMedia.mockResolvedValueOnce(sheetBuffer);

    const result = await controller.splitImage({
      borderInset: 0,
      gridCols: 2,
      gridRows: 2,
      imageUrl: 'https://cdn.genfeed.ai/ingredients/images/sheet.jpg',
    });

    expect(storage.upload).not.toHaveBeenCalled();
    expect(result.count).toBe(4);
    expect(
      (result.frames as string[]).every((frame) => typeof frame === 'string'),
    ).toBe(true);
  });
});
