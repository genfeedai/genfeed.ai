import { generateKeyPairSync } from 'node:crypto';
import { BrandKitAssetsService } from '@api/collections/brands/services/brand-kit-assets.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { ConfigService } from '@libs/config/config.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { probeImageMimeType } = vi.hoisted(() => ({
  probeImageMimeType: vi.fn(),
}));
vi.mock(
  '@api/collections/brands/utils/brand-kit-image-probe.util',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@api/collections/brands/utils/brand-kit-image-probe.util')
    >()),
    probeImageMimeType,
  }),
);

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { format: 'pem', type: 'pkcs1' },
  publicKeyEncoding: { format: 'pem', type: 'spki' },
});

const AVATAR = 'https://cdn.genfeed.ai/ingredients/social-avatars/cred-1';
const TENANT_IMAGE = 'https://cdn.genfeed.ai/ingredients/images/other-org.jpg';

describe('BrandKitAssetsService.importBrandKitAssets CDN fetch', () => {
  let assetFindFirst: ReturnType<typeof vi.fn>;
  let assetUpdateMany: ReturnType<typeof vi.fn>;
  let assetCreate: ReturnType<typeof vi.fn>;
  let assetUpdate: ReturnType<typeof vi.fn>;
  let uploadToS3: ReturnType<typeof vi.fn>;
  let service: BrandKitAssetsService;

  function createService(isDeliveryEnabled: boolean): BrandKitAssetsService {
    return new BrandKitAssetsService(
      {
        asset: {
          create: assetCreate,
          findFirst: assetFindFirst,
          update: assetUpdate,
          updateMany: assetUpdateMany,
        },
      } as unknown as PrismaService,
      {
        invalidate: vi.fn(),
        invalidateByTags: vi.fn(),
      } as unknown as CacheInvalidationService,
      { uploadToS3 } as unknown as FilesClientService,
      {
        isAuthorizedMediaDeliveryEnabled: isDeliveryEnabled,
        mediaUrlConfig: {
          cdnUrl: 'https://cdn.genfeed.ai',
          signing: { keyPairId: 'KEYPAIR', privateKey, ttlSeconds: 900 },
        },
      } as unknown as ConfigService,
    );
  }

  async function importCandidate(url: string) {
    return service.importBrandKitAssets(
      'brand-1',
      'org-1',
      'user-1',
      {
        assets: [
          {
            candidateId: 'c1',
            label: 'profile image',
            mimeType: 'image/jpeg',
            role: 'logo',
            url,
          },
        ],
      } as never,
      async () => ({ id: 'brand-1' }) as never,
    );
  }

  beforeEach(() => {
    assetFindFirst = vi.fn().mockResolvedValue(null);
    assetUpdateMany = vi.fn().mockResolvedValue({ count: 0 });
    assetCreate = vi.fn().mockResolvedValue({ id: 'asset-1' });
    assetUpdate = vi.fn().mockResolvedValue({});
    uploadToS3 = vi.fn().mockResolvedValue({ size: 1024 });
    service = createService(true);
  });

  describe('private warm-up starters', () => {
    const candidate = {
      candidateId: 'banner:2',
      role: 'banner',
      sourceType: 'website',
      url: 'https://example.com/opengraph-image?v=2',
      width: 1200,
      height: 630,
    } as const;

    function importStarter() {
      return service.importWarmupStarter(
        'brand-1',
        'org-1',
        'user-1',
        'warmup-1',
        candidate,
        async () => ({ id: 'brand-1' }) as never,
      );
    }

    beforeEach(() => {
      probeImageMimeType.mockResolvedValue('image/png');
    });

    it('stores the reviewed image separately and leaves the master and kit references alone', async () => {
      assetFindFirst.mockImplementation(async ({ where }) =>
        where.category === 'BANNER' && !where.origin ? { id: 'master' } : null,
      );
      expect(await importStarter()).toBe('asset-1');

      const data = assetCreate.mock.calls[0][0].data;
      expect(data).toMatchObject({
        category: 'WARMUP_STARTER',
        externalId: 'warmup-1',
        mimeType: 'image/png',
        origin: candidate.url,
        parentBrandId: 'brand-1',
        parentOrgId: 'org-1',
        parentType: 'BRAND',
        userId: 'user-1',
      });
      expect(data.kitSlot).toBeUndefined();
      expect(data.referenceCategory).toBeUndefined();
      expect(assetUpdate.mock.calls[0][0]).toMatchObject({
        where: { id: 'asset-1' },
        data: { cloudObjectKey: 'references/asset-1' },
      });
      expect(assetUpdateMany).not.toHaveBeenCalled();
    });

    it('recovers only a stored starter for the same operator, workspace and source', async () => {
      assetFindFirst.mockResolvedValue({ id: 'previous-upload' });
      expect(await importStarter()).toBe('previous-upload');
      expect(assetFindFirst.mock.calls[0][0].where).toMatchObject({
        category: 'WARMUP_STARTER',
        externalId: 'warmup-1',
        origin: candidate.url,
        parentBrandId: 'brand-1',
        parentOrgId: 'org-1',
        parentType: 'BRAND',
        userId: 'user-1',
        isDeleted: false,
        cloudObjectKey: { not: null },
      });
      expect(assetCreate).not.toHaveBeenCalled();
    });

    it('discards a failed download without resolving a starter id', async () => {
      uploadToS3.mockResolvedValue({ contentType: 'text/html', size: 1024 });
      expect(await importStarter()).toBeUndefined();
      expect(assetUpdate).toHaveBeenCalledWith({
        where: { id: 'asset-1' },
        data: { isDeleted: true },
      });
    });
  });

  it('downloads a mirrored social avatar with a signed URL but keeps the plain URL as origin', async () => {
    await importCandidate(AVATAR);

    const fetched = new URL(uploadToS3.mock.calls[0][2].url);
    expect(`${fetched.origin}${fetched.pathname}`).toBe(AVATAR);
    expect(fetched.searchParams.get('Signature')).toBeTruthy();
    expect(assetCreate.mock.calls[0][0].data.origin).toBe(AVATAR);
  });

  it('never signs other CDN paths for a caller-supplied URL', async () => {
    await importCandidate(TENANT_IMAGE);

    expect(uploadToS3.mock.calls[0][2].url).toBe(TENANT_IMAGE);
  });

  it('leaves the URL alone when authorized delivery is off', async () => {
    service = createService(false);
    await importCandidate(AVATAR);

    expect(uploadToS3.mock.calls[0][2].url).toBe(AVATAR);
  });
  describe('candidates that name no image type', () => {
    function importUntyped() {
      return service.importBrandKitAssets(
        'brand-1',
        'org-1',
        'user-1',
        {
          assets: [
            {
              candidateId: 'c1',
              label: 'banner',
              role: 'banner',
              url: 'https://example.com/opengraph-image?v=1',
            },
          ],
        } as never,
        async () => ({ id: 'brand-1' }) as never,
      );
    }

    it('imports an extensionless image typed from its response', async () => {
      probeImageMimeType.mockResolvedValue('image/png');

      const result = await importUntyped();

      expect(result.status).toBe('accepted');
      expect(assetCreate.mock.calls[0][0].data.mimeType).toBe('image/png');
    });

    it('records the type the files service stored, not the probed one', async () => {
      probeImageMimeType.mockResolvedValue('image/png');
      uploadToS3.mockResolvedValue({ contentType: 'image/webp', size: 1024 });

      const result = await importUntyped();

      expect(result.status).toBe('accepted');
      expect(assetUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ mimeType: 'image/webp' }),
        }),
      );
    });

    it('fails the import when the download was not an image', async () => {
      probeImageMimeType.mockResolvedValue('image/png');
      uploadToS3.mockResolvedValue({ contentType: 'text/html', size: 1024 });

      const result = await importUntyped();

      expect(result).toMatchObject({
        diagnostics: [{ code: 'brand_kit_asset_unknown_content_type' }],
        status: 'blocked',
      });
      expect(assetUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ isDeleted: true }),
        }),
      );
    });

    it('still refuses one that is not a supported image', async () => {
      probeImageMimeType.mockResolvedValue(undefined);

      const result = await importUntyped();

      expect(result.status).toBe('blocked');
      expect(assetCreate).not.toHaveBeenCalled();
    });
  });

  describe('SVG logos', () => {
    async function importLogo(url: string, mimeType?: string) {
      return service.importBrandKitAssets(
        'brand-1',
        'org-1',
        'user-1',
        {
          assets: [
            {
              candidateId: 'c1',
              label: 'site logo',
              mimeType,
              role: 'logo',
              url,
            },
          ],
        } as never,
        async () => ({ id: 'brand-1' }) as never,
      );
    }

    it.each([
      [
        'declared image/svg+xml',
        'https://example.com/logo.svg',
        'image/svg+xml',
      ],
      ['a .svg extension only', 'https://example.com/logo.svg', undefined],
    ])(
      'imports an SVG logo with %s and records it as a PNG',
      async (_name, url, mimeType) => {
        const result = await importLogo(url, mimeType);

        expect(result.results[0]).toMatchObject({ status: 'imported' });
        expect(assetCreate.mock.calls[0][0].data).toMatchObject({
          mimeType: 'image/png',
          origin: url,
          originalFileName: 'logo.png',
        });
      },
    );

    it('still rejects an unsupported image type', async () => {
      const result = await importLogo(
        'https://example.com/logo.bmp',
        'image/bmp',
      );

      expect(result.results[0]).toMatchObject({ status: 'failed' });
      expect(assetCreate).not.toHaveBeenCalled();
    });
  });
});
