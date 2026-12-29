import { NotFoundException } from '@api/exceptions/not-found.exception';
import { BRAND_END_CARD_MIME_TYPES } from '@genfeedai/contracts/constants';
import type { Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

/**
 * Validates a brand's chosen watermark logo asset before it is persisted onto
 * the brand record. Split out of BrandsService (#4501) so watermark/export
 * concerns do not keep growing the core brand CRUD service past the file-lines
 * ratchet.
 *
 * Every check reads through the caller's transaction: a second connection
 * could wait for the pool while that transaction holds the brand's locks.
 */
@Traced()
@Injectable()
export class BrandWatermarkLogoService {
  /** Checks every brand kit asset an update points the brand at. */
  async validateKitSettings(
    tx: Prisma.TransactionClient,
    brandId: string,
    organizationId: string,
    update: {
      endCardAssetId?: string | null;
      isEndCardEnabled?: boolean;
      isLutEnabled?: boolean;
      watermarkLightLogoId?: string | null;
      watermarkLiveLogoId?: string | null;
      watermarkLogoId?: string | null;
    },
  ): Promise<void> {
    for (const logoId of [
      update.watermarkLogoId,
      update.watermarkLightLogoId,
      update.watermarkLiveLogoId,
    ]) {
      if (logoId) {
        await this.validateWatermarkLogo(tx, brandId, organizationId, logoId);
      }
    }
    await this.validateEndCardSettings(tx, brandId, organizationId, update);
    await this.validateLutSettings(tx, brandId, organizationId, update);
  }

  /** Turning the grade on needs a LUT uploaded to this brand first. */
  async validateLutSettings(
    tx: Prisma.TransactionClient,
    brandId: string,
    organizationId: string,
    update: { isLutEnabled?: boolean },
  ): Promise<void> {
    if (!update.isLutEnabled) return;
    const brand = await tx.brand.findFirst({
      select: { lutStorageKey: true },
      where: { id: brandId, organizationId, isDeleted: false },
    });
    if (!brand) throw new NotFoundException('Brand', brandId);
    if (!brand.lutStorageKey)
      throw new BadRequestException(
        'Upload a .cube LUT before turning the colour grade on',
      );
  }

  async validateWatermarkLogo(
    tx: Prisma.TransactionClient,
    brandId: string,
    organizationId: string,
    logoId: string,
  ): Promise<void> {
    const brand = await tx.brand.findFirst({
      where: { id: brandId, organizationId, isDeleted: false },
      select: { id: true },
    });
    if (!brand) throw new NotFoundException('Brand', brandId);
    const logo = await tx.asset.findFirst({
      where: {
        id: logoId,
        parentOrgId: organizationId,
        parentBrandId: brandId,
        parentType: 'BRAND',
        isDeleted: false,
      },
      select: { mimeType: true },
    });
    if (!logo?.mimeType?.startsWith('image/'))
      throw new BadRequestException(
        'The watermark logo must be an image belonging to this brand',
      );
  }

  /**
   * An end card turned on needs a still image from this brand's own kit. The
   * brand's stored values fill whichever of the two the update leaves out.
   */
  async validateEndCardSettings(
    tx: Prisma.TransactionClient,
    brandId: string,
    organizationId: string,
    update: { endCardAssetId?: string | null; isEndCardEnabled?: boolean },
  ): Promise<void> {
    if (
      update.endCardAssetId === undefined &&
      update.isEndCardEnabled === undefined
    )
      return;
    const brand = await tx.brand.findFirst({
      where: { id: brandId, organizationId, isDeleted: false },
      select: { endCardAssetId: true, isEndCardEnabled: true },
    });
    if (!brand) throw new NotFoundException('Brand', brandId);
    const assetId =
      update.endCardAssetId !== undefined
        ? update.endCardAssetId
        : brand.endCardAssetId;
    const isEnabled = update.isEndCardEnabled ?? brand.isEndCardEnabled;
    if (!assetId) {
      if (isEnabled)
        throw new BadRequestException(
          'Choose an end card image before turning the end card on',
        );
      return;
    }
    // A disabled card keeps its stored image; only a new image needs a check.
    if (!isEnabled && assetId === brand.endCardAssetId) return;
    const asset = await tx.asset.findFirst({
      where: {
        id: assetId,
        parentOrgId: organizationId,
        parentBrandId: brandId,
        parentType: 'BRAND',
        isDeleted: false,
      },
      select: { mimeType: true },
    });
    if (!BRAND_END_CARD_MIME_TYPES.includes(asset?.mimeType ?? ''))
      throw new BadRequestException(
        'The end card must be a PNG, JPEG or WebP image belonging to this brand',
      );
  }
}
