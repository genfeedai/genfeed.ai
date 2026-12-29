import { NotFoundException } from '@api/exceptions/not-found.exception';

// Real, schema-derived getModelMeta/PRISMA_MODEL_METADATA.Brand via the light
// @genfeedai/prisma/testing subpath — no heavy PrismaClient/runtime import
// required.
vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import { BrandWatermarkLogoService } from '@api/collections/brands/services/brand-watermark-logo.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { BadRequestException } from '@nestjs/common';

describe('BrandWatermarkLogoService', () => {
  let service: BrandWatermarkLogoService;
  let prisma: ReturnType<typeof asPrismaService>;
  let delegate: Record<string, ReturnType<typeof vi.fn>>;
  let assetDelegate: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    delegate = {
      findFirst: vi.fn(),
    };
    assetDelegate = {
      findFirst: vi.fn(),
    };

    prisma = asPrismaService({
      asset: assetDelegate,
      brand: delegate,
    });

    service = new BrandWatermarkLogoService();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('validateKitSettings', () => {
    it('checks the light and live marks like the default one', async () => {
      delegate.findFirst.mockResolvedValue({ id: 'brand-1' });
      assetDelegate.findFirst.mockResolvedValue({ mimeType: 'image/png' });

      await service.validateKitSettings(prisma, 'brand-1', 'org-1', {
        watermarkLightLogoId: 'logo-light',
        watermarkLiveLogoId: 'logo-live',
      });

      expect(
        assetDelegate.findFirst.mock.calls.map((call) => call[0].where.id),
      ).toEqual(['logo-light', 'logo-live']);
    });

    it('rejects a live mark from another brand', async () => {
      delegate.findFirst.mockResolvedValue({ id: 'brand-1' });
      assetDelegate.findFirst.mockResolvedValue(null);

      await expect(
        service.validateKitSettings(prisma, 'brand-1', 'org-1', {
          watermarkLiveLogoId: 'foreign',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('validateWatermarkLogo', () => {
    it('rejects watermark logos outside the current brand', async () => {
      delegate.findFirst.mockResolvedValue({
        id: 'brand-1',
        organizationId: 'org-1',
      });
      assetDelegate.findFirst.mockResolvedValue(null);

      await expect(
        service.validateWatermarkLogo(prisma, 'brand-1', 'org-1', 'other-logo'),
      ).rejects.toThrow(BadRequestException);
      expect(delegate.findFirst).toHaveBeenCalledWith({
        where: { id: 'brand-1', organizationId: 'org-1', isDeleted: false },
        select: { id: true },
      });
      expect(assetDelegate.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'other-logo',
          parentOrgId: 'org-1',
          parentBrandId: 'brand-1',
          parentType: 'BRAND',
          isDeleted: false,
        },
        select: { mimeType: true },
      });
    });

    it('rejects when the brand does not exist', async () => {
      delegate.findFirst.mockResolvedValue(null);

      await expect(
        service.validateWatermarkLogo(prisma, 'brand-1', 'org-1', 'logo-1'),
      ).rejects.toThrow(NotFoundException);
      expect(assetDelegate.findFirst).not.toHaveBeenCalled();
    });

    it('rejects a non-image asset as the watermark logo', async () => {
      delegate.findFirst.mockResolvedValue({
        id: 'brand-1',
        organizationId: 'org-1',
      });
      assetDelegate.findFirst.mockResolvedValue({
        id: 'logo-1',
        mimeType: 'application/pdf',
      });

      await expect(
        service.validateWatermarkLogo(prisma, 'brand-1', 'org-1', 'logo-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects a watermark logo with a null MIME type', async () => {
      delegate.findFirst.mockResolvedValue({
        id: 'brand-1',
        organizationId: 'org-1',
      });
      assetDelegate.findFirst.mockResolvedValue({
        id: 'logo-1',
        mimeType: null,
      });

      await expect(
        service.validateWatermarkLogo(prisma, 'brand-1', 'org-1', 'logo-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('accepts a valid image logo belonging to the brand', async () => {
      delegate.findFirst.mockResolvedValue({
        id: 'brand-1',
        organizationId: 'org-1',
      });
      assetDelegate.findFirst.mockResolvedValue({
        id: 'logo-1',
        mimeType: 'image/png',
      });

      await expect(
        service.validateWatermarkLogo(prisma, 'brand-1', 'org-1', 'logo-1'),
      ).resolves.toBeUndefined();
    });
  });

  describe('validateEndCardSettings', () => {
    const brand = {
      endCardAssetId: null as string | null,
      id: 'brand-1',
      isEndCardEnabled: false,
      organizationId: 'org-1',
    };

    it('does nothing when the update leaves the end card alone', async () => {
      await expect(
        service.validateEndCardSettings(prisma, 'brand-1', 'org-1', {}),
      ).resolves.toBeUndefined();
      expect(delegate.findFirst).not.toHaveBeenCalled();
    });

    it('rejects a missing brand', async () => {
      delegate.findFirst.mockResolvedValue(null);
      await expect(
        service.validateEndCardSettings(prisma, 'brand-1', 'org-1', {
          isEndCardEnabled: true,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects turning the end card on when the brand has no image', async () => {
      delegate.findFirst.mockResolvedValue(brand);
      await expect(
        service.validateEndCardSettings(prisma, 'brand-1', 'org-1', {
          isEndCardEnabled: true,
        }),
      ).rejects.toThrow('Choose an end card image');
    });

    it('uses the stored image when only the switch changes', async () => {
      delegate.findFirst.mockResolvedValue({
        ...brand,
        endCardAssetId: 'asset-1',
      });
      assetDelegate.findFirst.mockResolvedValue({
        id: 'asset-1',
        mimeType: 'image/webp',
      });
      await expect(
        service.validateEndCardSettings(prisma, 'brand-1', 'org-1', {
          isEndCardEnabled: true,
        }),
      ).resolves.toBeUndefined();
      expect(assetDelegate.findFirst).toHaveBeenCalledWith({
        where: {
          id: 'asset-1',
          parentOrgId: 'org-1',
          parentBrandId: 'brand-1',
          parentType: 'BRAND',
          isDeleted: false,
        },
        select: { mimeType: true },
      });
    });

    it('allows clearing the image while the end card is off', async () => {
      delegate.findFirst.mockResolvedValue({
        ...brand,
        endCardAssetId: 'asset-1',
      });
      await expect(
        service.validateEndCardSettings(prisma, 'brand-1', 'org-1', {
          endCardAssetId: null,
          isEndCardEnabled: false,
        }),
      ).resolves.toBeUndefined();
      expect(assetDelegate.findFirst).not.toHaveBeenCalled();
    });

    it('lets a disabled card keep a stored image that is no longer valid', async () => {
      delegate.findFirst.mockResolvedValue({
        ...brand,
        endCardAssetId: 'asset-1',
        isEndCardEnabled: true,
      });
      assetDelegate.findFirst.mockResolvedValue(null);
      await expect(
        service.validateEndCardSettings(prisma, 'brand-1', 'org-1', {
          endCardAssetId: 'asset-1',
          isEndCardEnabled: false,
        }),
      ).resolves.toBeUndefined();
    });

    it('still checks a new image while the card is off', async () => {
      delegate.findFirst.mockResolvedValue({
        ...brand,
        endCardAssetId: 'asset-1',
      });
      assetDelegate.findFirst.mockResolvedValue(null);
      await expect(
        service.validateEndCardSettings(prisma, 'brand-1', 'org-1', {
          endCardAssetId: 'asset-2',
          isEndCardEnabled: false,
        }),
      ).rejects.toThrow('must be a PNG, JPEG or WebP');
    });

    it.each([
      ['another brand’s asset', null],
      ['a GIF', { id: 'asset-1', mimeType: 'image/gif' }],
      ['a PDF', { id: 'asset-1', mimeType: 'application/pdf' }],
      ['an asset without a MIME type', { id: 'asset-1', mimeType: null }],
    ])('rejects %s as the end card', async (_label, asset) => {
      delegate.findFirst.mockResolvedValue(brand);
      assetDelegate.findFirst.mockResolvedValue(asset);
      await expect(
        service.validateEndCardSettings(prisma, 'brand-1', 'org-1', {
          endCardAssetId: 'asset-1',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
