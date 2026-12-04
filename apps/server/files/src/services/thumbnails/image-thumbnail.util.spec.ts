import {
  deriveImageThumbnailKey,
  generateAndUploadImageThumbnail,
  generateImageThumbnail,
  IMAGE_THUMBNAIL_MAX_DIMENSION,
  isThumbnailEligibleMimeType,
  shouldGenerateImageThumbnail,
} from '@files/services/thumbnails/image-thumbnail.util';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

async function createTestPng(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      background: { alpha: 1, b: 220, g: 120, r: 40 },
      channels: 4,
      height,
      width,
    },
  })
    .png()
    .toBuffer();
}

describe('image-thumbnail.util', () => {
  describe('isThumbnailEligibleMimeType', () => {
    it.each([
      'image/png',
      'image/jpeg',
      'image/jpg',
      'image/webp',
      'image/avif',
      'image/tiff',
      'IMAGE/PNG; charset=utf-8',
    ])('accepts raster MIME type %s', (mime) => {
      expect(isThumbnailEligibleMimeType(mime)).toBe(true);
    });

    it.each([
      'image/svg+xml',
      'image/gif',
      'video/mp4',
      'audio/mpeg',
      'application/pdf',
      'application/octet-stream',
      undefined,
      '',
    ])('skips non-raster or excluded MIME type %s', (mime) => {
      expect(isThumbnailEligibleMimeType(mime)).toBe(false);
    });
  });

  describe('deriveImageThumbnailKey', () => {
    it('strips known raster extensions and appends -thumb.webp in the same prefix', () => {
      expect(deriveImageThumbnailKey('ingredients/images/uuid-1.png')).toBe(
        'ingredients/images/uuid-1-thumb.webp',
      );
      expect(deriveImageThumbnailKey('ingredients/images/photo.v2.JPEG')).toBe(
        'ingredients/images/photo.v2-thumb.webp',
      );
      expect(deriveImageThumbnailKey('ingredients/images/uuid-2')).toBe(
        'ingredients/images/uuid-2-thumb.webp',
      );
      expect(deriveImageThumbnailKey('flat-key.webp')).toBe(
        'flat-key-thumb.webp',
      );
    });
  });

  describe('shouldGenerateImageThumbnail', () => {
    it('skips an already compact <=640px <=80KB WebP', () => {
      expect(
        shouldGenerateImageThumbnail({
          byteLength: 32_000,
          height: 480,
          processedContentType: 'image/webp',
          sourceContentType: 'image/webp',
          width: 640,
        }),
      ).toBe(false);
    });

    it('generates for a large WebP (>640px or >80KB) and for any PNG/JPEG', () => {
      expect(
        shouldGenerateImageThumbnail({
          byteLength: 25_000,
          height: 900,
          processedContentType: 'image/webp',
          sourceContentType: 'image/webp',
          width: 1200,
        }),
      ).toBe(true);
      expect(
        shouldGenerateImageThumbnail({
          byteLength: 95_000,
          height: 500,
          processedContentType: 'image/webp',
          sourceContentType: 'image/webp',
          width: 500,
        }),
      ).toBe(true);
      expect(
        shouldGenerateImageThumbnail({
          byteLength: 20_000,
          height: 400,
          processedContentType: 'image/png',
          sourceContentType: 'image/png',
          width: 400,
        }),
      ).toBe(true);
    });

    it('skips SVG even when rasterized to PNG', () => {
      expect(
        shouldGenerateImageThumbnail({
          byteLength: 50_000,
          height: 1024,
          processedContentType: 'image/png',
          sourceContentType: 'image/svg+xml',
          width: 2048,
        }),
      ).toBe(false);
    });
  });

  describe('generateImageThumbnail (real Sharp)', () => {
    it('resizes a large PNG to <= 640px WebP preserving aspect ratio without enlargement', async () => {
      const largePng = await createTestPng(1600, 1200);
      const result = await generateImageThumbnail(largePng);

      expect(result.contentType).toBe('image/webp');
      expect(result.width).toBe(IMAGE_THUMBNAIL_MAX_DIMENSION);
      expect(result.height).toBe(480);

      const meta = await sharp(result.buffer).metadata();
      expect(meta.format).toBe('webp');
      expect(meta.width).toBe(640);
      expect(meta.height).toBe(480);
    });

    it('does not enlarge a small PNG smaller than 640px', async () => {
      const smallPng = await createTestPng(320, 200);
      const result = await generateImageThumbnail(smallPng);

      expect(result.width).toBe(320);
      expect(result.height).toBe(200);
      expect(result.contentType).toBe('image/webp');
    });
  });

  describe('generateAndUploadImageThumbnail', () => {
    it('uploads the generated WebP thumbnail to the sibling storage key', async () => {
      const largePng = await createTestPng(1280, 720);
      const upload = vi.fn(async (_buf: Buffer, key: string) => key);
      const getUrl = vi.fn((key: string) => `https://cdn.example.com/${key}`);
      const warn = vi.fn();

      const uploaded = await generateAndUploadImageThumbnail({
        body: largePng,
        height: 720,
        logger: { warn },
        processedContentType: 'image/png',
        sourceContentType: 'image/png',
        storage: { getUrl, upload },
        storagePath: 'ingredients/images/photo-1.png',
        width: 1280,
      });

      expect(uploaded).toEqual({
        thumbnailKey: 'ingredients/images/photo-1-thumb.webp',
        thumbnailUrl:
          'https://cdn.example.com/ingredients/images/photo-1-thumb.webp',
      });
      expect(upload).toHaveBeenCalledWith(
        expect.any(Buffer),
        'ingredients/images/photo-1-thumb.webp',
        'image/webp',
      );
      expect(warn).not.toHaveBeenCalled();
    });

    it('fails open when Sharp cannot decode corrupt bytes', async () => {
      const upload = vi.fn();
      const getUrl = vi.fn();
      const warn = vi.fn();

      const uploaded = await generateAndUploadImageThumbnail({
        body: Buffer.from('not-a-valid-image'),
        height: 1000,
        logger: { warn },
        processedContentType: 'image/png',
        sourceContentType: 'image/png',
        storage: { getUrl, upload },
        storagePath: 'ingredients/images/corrupt.png',
        width: 1000,
      });

      expect(uploaded).toBeUndefined();
      expect(upload).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledOnce();
    });

    it('fails open when thumbnail storage upload rejects', async () => {
      const largePng = await createTestPng(800, 800);
      const upload = vi.fn().mockRejectedValue(new Error('S3 transient error'));
      const getUrl = vi.fn();
      const warn = vi.fn();

      const uploaded = await generateAndUploadImageThumbnail({
        body: largePng,
        height: 800,
        logger: { warn },
        processedContentType: 'image/png',
        sourceContentType: 'image/png',
        storage: { getUrl, upload },
        storagePath: 'ingredients/images/photo-2.png',
        width: 800,
      });

      expect(uploaded).toBeUndefined();
      expect(warn).toHaveBeenCalledOnce();
    });
  });
});
