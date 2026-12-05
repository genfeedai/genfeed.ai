import { ConfigService } from '@files/config/config.service';
import type { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import type { FileRuntimeSettingsService } from '@files/services/runtime-settings/file-runtime-settings.service';
import { UploadService } from '@files/services/upload/upload.service';
import type { StorageProvider } from '@genfeedai/storage';
import type { LoggerService } from '@libs/logger/logger.service';
import sharp from 'sharp';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><circle cx="25" cy="25" r="20" fill="#ff0000"/></svg>`;

async function createPng(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      background: { alpha: 1, b: 180, g: 90, r: 20 },
      channels: 4,
      height,
      width,
    },
  })
    .png()
    .toBuffer();
}

describe('UploadService image thumbnails (real Sharp)', () => {
  let uploads: Array<{ body: Buffer; contentType: string; key: string }>;
  let uploadFn: ReturnType<typeof vi.fn>;
  let warnFn: ReturnType<typeof vi.fn>;
  let service: UploadService;

  beforeEach(() => {
    uploads = [];
    uploadFn = vi.fn(async (body: Buffer, key: string, contentType: string) => {
      uploads.push({ body, contentType, key });
      return key;
    });
    warnFn = vi.fn();

    const storage = {
      getUrl: (key: string) => `https://cdn.example.com/${key}`,
      upload: uploadFn,
    } as unknown as StorageProvider;

    service = new UploadService(
      {
        get: async () => ({ imageCompressionQuality: 85 }),
      } as unknown as FileRuntimeSettingsService,
      { get: () => undefined } as unknown as ConfigService,
      {} as FFmpegService,
      {
        error: vi.fn(),
        log: vi.fn(),
        warn: warnFn,
      } as unknown as LoggerService,
      storage,
    );
  });

  it('generates and uploads a <= 640px WebP thumbnail in parallel for a large PNG', async () => {
    const largePng = await createPng(1600, 1200);

    const result = await service.uploadToS3('photo-1.png', 'images', {
      contentType: 'image/png',
      data: largePng,
      type: 'buffer',
    });

    expect(result.s3Key).toBe('ingredients/images/photo-1.png');
    expect(result.publicUrl).toBe(
      'https://cdn.example.com/ingredients/images/photo-1.png',
    );
    expect(result.thumbnailKey).toBe('ingredients/images/photo-1-thumb.webp');
    expect(result.thumbnailUrl).toBe(
      'https://cdn.example.com/ingredients/images/photo-1-thumb.webp',
    );

    const thumbUpload = uploads.find(
      (entry) => entry.key === 'ingredients/images/photo-1-thumb.webp',
    );
    expect(thumbUpload).toBeDefined();
    expect(thumbUpload?.contentType).toBe('image/webp');
    const thumbMeta = await sharp(thumbUpload?.body as Buffer).metadata();
    expect(thumbMeta.format).toBe('webp');
    expect(thumbMeta.width).toBe(640);
    expect(thumbMeta.height).toBe(480);
  });

  it('skips thumbnail generation for SVG and non-image uploads', async () => {
    const svgResult = await service.uploadToS3('brand-logo', 'logos', {
      contentType: 'image/svg+xml',
      data: Buffer.from(LOGO_SVG),
      type: 'buffer',
    });
    expect(svgResult.thumbnailKey).toBeUndefined();
    expect(svgResult.thumbnailUrl).toBeUndefined();
    expect(uploads).toHaveLength(1);

    uploads = [];
    const zipResult = await service.uploadToS3('archive.zip', 'files', {
      contentType: 'application/zip',
      data: Buffer.from('PK\x03\x04'),
      type: 'buffer',
    });
    expect(zipResult.thumbnailKey).toBeUndefined();
    expect(zipResult.thumbnailUrl).toBeUndefined();
    expect(uploads).toHaveLength(1);
  });

  it('does not fail the main upload when the thumbnail upload fails', async () => {
    const largePng = await createPng(1200, 900);
    uploadFn.mockImplementation(
      async (body: Buffer, key: string, contentType: string) => {
        if (key.endsWith('-thumb.webp')) {
          throw new Error('thumbnail write failed');
        }
        uploads.push({ body, contentType, key });
        return key;
      },
    );

    const result = await service.uploadToS3('resilient.png', 'images', {
      contentType: 'image/png',
      data: largePng,
      type: 'buffer',
    });

    expect(result.s3Key).toBe('ingredients/images/resilient.png');
    expect(result.publicUrl).toBe(
      'https://cdn.example.com/ingredients/images/resilient.png',
    );
    expect(result.thumbnailKey).toBeUndefined();
    expect(result.thumbnailUrl).toBeUndefined();
    expect(warnFn).toHaveBeenCalledOnce();
  });
});
