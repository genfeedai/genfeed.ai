import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BRAND_ASSET_CACHE_TAGS } from '@api/collections/assets/constants/asset-cache-tags.constant';
import { ASSET_ORIGIN_GENERATION_PENDING } from '@api/collections/assets/constants/asset-origin.constant';
import type { CreateAssetDto } from '@api/collections/assets/dto/create-asset.dto';
import type { CreateFromIngredientDto } from '@api/collections/assets/dto/create-from-ingredient.dto';
import type { ILogoUploadIntake } from '@api/collections/assets/interfaces/logo-upload-intake.interface';
import type { AssetDocument } from '@api/collections/assets/schemas/asset.schema';
import { AssetsService } from '@api/collections/assets/services/assets.service';
import { getAssetParentId } from '@api/collections/assets/utils/asset-parent.util';
import {
  brandKitSlotWhere,
  isBrandKitSlotCategory,
  resolveBrandKitSlot,
} from '@api/collections/assets/utils/brand-kit-slot.util';
import { readLogoUploadIntake } from '@api/collections/assets/utils/logo-upload-intake.util';
import { resolveParentOrganizationId } from '@api/collections/assets/utils/parent-organization.util';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { ValidationException } from '@api/exceptions/validation.exception';
import { InputValidationUtil } from '@api/helpers/utils/input-validation/input-validation.util';
import { returnNotFound } from '@api/helpers/utils/response/response.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { CacheService } from '@api/services/cache/cache.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  AssetCategory,
  AssetParent,
  BrandKitSlot,
  categoryToPlural,
  FileInputType,
  IngredientCategory,
} from '@genfeedai/contracts';
import { assertSafeObjectKey, createStorageProvider } from '@genfeedai/storage';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

const HTTP_URL_PATTERN = /^https?:\/\//i;

/**
 * The stored key of an image ingredient to copy from: its recorded `s3Key`,
 * else the key legacy uploads were stored under (`ingredients/images/<id>`).
 * A URL is no key, so it falls back too.
 */
function resolveIngredientSourceKey(
  s3Key: string | null | undefined,
  ingredientId: string,
): string {
  const recorded = s3Key?.trim();
  return recorded && !HTTP_URL_PATTERN.test(recorded)
    ? recorded
    : `ingredients/images/${ingredientId}`;
}

const INGREDIENT_PATH_PATTERN = /ingredients\/([^/]+)\/(.+)$/;
const INGREDIENT_PATH_PREFIX_PATTERN = /^ingredients\/[^/]+\//;

@Traced()
@Injectable()
export class AssetIngestionService {
  private readonly constructorName = String(this.constructor.name);
  private readonly storage = createStorageProvider();

  constructor(
    private readonly assetsService: AssetsService,
    private readonly cacheService: CacheService,
    private readonly filesClientService: FilesClientService,
    private readonly ingredientsService: IngredientsService,
    private readonly loggerService: LoggerService,
    private readonly metadataService: MetadataService,
    private readonly websocketService: NotificationsPublisherService,
    private readonly prisma: PrismaService,
  ) {}

  async createUpload(
    user: User,
    file: Express.Multer.File,
    uploadDto: CreateAssetDto,
  ): Promise<AssetDocument> {
    if (uploadDto.category === AssetCategory.FONT)
      throw new BadRequestException('font_asset_dedicated_route_required');
    if (
      ![
        AssetCategory.LOGO,
        AssetCategory.BANNER,
        AssetCategory.REFERENCE,
      ].includes(uploadDto.category)
    )
      throw new BadRequestException('Invalid asset category');
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`, { category: uploadDto.category });

    try {
      const userId = user.userId ?? user.id;
      const parentId =
        uploadDto.parentId && isEntityId(uploadDto.parentId)
          ? uploadDto.parentId
          : undefined;
      const organizationId = parentId
        ? await resolveParentOrganizationId(
            this.prisma,
            user,
            uploadDto.parentType,
            parentId,
          )
        : undefined;
      // Only brand logos and banners fill a kit slot; an organization logo
      // or a reference has none.
      const kitSlot =
        uploadDto.parentType === AssetParent.BRAND
          ? resolveBrandKitSlot(uploadDto.category, uploadDto.kitSlot)
          : resolveBrandKitSlot(AssetCategory.REFERENCE, uploadDto.kitSlot);
      // Only a brand logo keeps an SVG original (#9706); read before the row
      // exists, so a refused file leaves nothing behind.
      const intake = await readLogoUploadIntake(
        file,
        uploadDto.category === AssetCategory.LOGO &&
          uploadDto.parentType === AssetParent.BRAND &&
          Boolean(parentId && organizationId),
      );
      const isBrandSlotUpload =
        uploadDto.parentType === AssetParent.BRAND &&
        isBrandKitSlotCategory(uploadDto.category) &&
        Boolean(parentId && organizationId);
      const entityData = {
        category: uploadDto.category,
        ...(kitSlot ? { kitSlot } : {}),
        // Pending until its file is stored, so no brand read picks the row
        // while the slot's previous image is still the usable one.
        ...(isBrandSlotUpload
          ? { origin: ASSET_ORIGIN_GENERATION_PENDING }
          : {}),
        ...(intake.originalFormat
          ? {
              originalFormat: intake.originalFormat,
              originalHeight: intake.originalHeight,
              originalWidth: intake.originalWidth,
            }
          : {}),
        parentId,
        parentOrgId: organizationId,
        parentType: uploadDto.parentType,
        userId,
      };

      this.loggerService.log(`${url} - Creating asset with data`, {
        entityData: {
          ...entityData,
          parentId: entityData.parentId,
          userId: entityData.userId,
        },
      });

      await this.replaceOrganizationLogo(uploadDto, entityData.parentId);

      const assetData = await this.assetsService.create(entityData);

      this.loggerService.log(`${url} - Asset created successfully`, {
        assetId: assetData.id,
        category: assetData.category,
        parentId: getAssetParentId(assetData),
        parentType: assetData.parentType,
      });

      await this.storeUploadInSlot(
        assetData.id,
        intake,
        uploadDto,
        kitSlot,
        entityData.parentId,
        organizationId,
        isBrandSlotUpload,
      );

      const brandParentId =
        uploadDto.parentType === AssetParent.BRAND &&
        [AssetCategory.LOGO, AssetCategory.BANNER].includes(uploadDto.category)
          ? entityData.parentId
          : undefined;

      // Only now does the new asset exist and resolve. Busting before the
      // create left a window where a public profile read re-cached the brand
      // with no logo for the full TTL.
      if (brandParentId) {
        await this.invalidateBrandAssets(brandParentId);
      }

      if (userId) {
        await this.publishAssetCompleted(assetData, userId);

        if (brandParentId) {
          await this.websocketService.publishBrandRefresh(
            brandParentId,
            userId,
            {
              assetId: assetData.id.toString(),
              category: uploadDto.category,
            },
          );
        }

        this.loggerService.log(`${url} - Published websocket event`, {
          assetId: assetData.id,
          category: assetData.category,
          userId,
        });
      }

      this.loggerService.log(`${url} completed`);
      return assetData;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }

  /** One logo per organization: the new upload replaces the previous one. */
  private async replaceOrganizationLogo(
    uploadDto: CreateAssetDto,
    parentId: string | undefined,
  ): Promise<void> {
    if (
      uploadDto.category !== AssetCategory.LOGO ||
      !parentId ||
      uploadDto.parentType !== AssetParent.ORGANIZATION
    ) {
      return;
    }
    await this.assetsService.patchAll(
      {
        category: AssetCategory.LOGO,
        parentOrgId: parentId,
        parentType: AssetParent.ORGANIZATION,
      },
      { isDeleted: true },
    );
    await this.cacheService.invalidateByTags(['organizations']);
  }

  /**
   * Store the uploaded file for a new asset. When the upload fails the new row
   * is removed, so the slot keeps its current image. Once stored, a brand logo
   * or banner replaces only the kit slot it fills: a brand keeps one live
   * asset per logo variant or platform slot.
   */
  private async storeUploadInSlot(
    assetId: string,
    intake: ILogoUploadIntake,
    uploadDto: CreateAssetDto,
    kitSlot: BrandKitSlot | undefined,
    parentId: string | undefined,
    organizationId: string | undefined,
    isPending: boolean,
  ): Promise<void> {
    try {
      await this.filesClientService.uploadToS3(
        assetId,
        categoryToPlural(uploadDto.category),
        {
          contentType: intake.contentType,
          data: intake.body,
          type: FileInputType.BUFFER,
        },
      );
      if (intake.vector && parentId && organizationId) {
        await this.storeVectorOriginal(
          assetId,
          intake.vector,
          parentId,
          organizationId,
        );
      }
    } catch (error: unknown) {
      await this.assetsService.remove(assetId);
      throw error;
    }

    if (isPending && organizationId) {
      await this.publishStoredAsset(assetId, organizationId);
    }

    if (
      isBrandKitSlotCategory(uploadDto.category) &&
      kitSlot &&
      parentId &&
      uploadDto.parentType === AssetParent.BRAND
    ) {
      await this.assetsService.patchAll(
        {
          category: uploadDto.category,
          id: { not: assetId },
          parentBrandId: parentId,
          parentType: AssetParent.BRAND,
          ...brandKitSlotWhere(uploadDto.category, kitSlot),
        },
        { isDeleted: true },
      );
    }
  }

  /**
   * Keep a sanitized SVG logo beside its raster. It is stored as an opaque
   * download, never as `image/svg+xml`, so the media origin cannot render it;
   * the brand kit download route serves it with a locked-down policy.
   */
  private async storeVectorOriginal(
    assetId: string,
    vector: Buffer,
    brandId: string,
    organizationId: string,
  ): Promise<void> {
    const key = assertSafeObjectKey(
      `brand-vectors/${organizationId}/${brandId}/${assetId}/${randomUUID()}.svg`,
      () => new BadRequestException('svg_logo_unstorable'),
    );
    try {
      await this.storage.upload(vector, key, 'application/octet-stream');
    } catch {
      throw new ServiceUnavailableException('svg_logo_unstorable');
    }
    await this.prisma.asset.updateMany({
      data: { vectorObjectKey: key },
      where: { id: assetId, isDeleted: false, parentOrgId: organizationId },
    });
  }

  async createFromIngredient(
    user: User,
    createFromIngredientDto: CreateFromIngredientDto,
  ): Promise<AssetDocument> {
    if (createFromIngredientDto.category === AssetCategory.FONT)
      throw new BadRequestException('font_asset_dedicated_route_required');
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const validatedIngredientId = InputValidationUtil.validateEntityId(
      createFromIngredientDto.ingredientId,
      'ingredientId',
    );
    const validatedCategory = createFromIngredientDto.category;

    if (
      ![AssetCategory.LOGO, AssetCategory.BANNER].includes(validatedCategory)
    ) {
      throw new ValidationException('Category must be logo or banner');
    }

    const validatedParent = InputValidationUtil.validateEntityId(
      createFromIngredientDto.parentId,
      'parentId',
    );
    const organizationId = await resolveParentOrganizationId(
      this.prisma,
      user,
      AssetParent.BRAND,
      validatedParent,
    );
    const userId = user.userId ?? user.id;
    const ingredient = await this.ingredientsService.findOneSelect(
      { id: validatedIngredientId, isDeleted: false, organizationId, userId },
      { category: true, metadataId: true, s3Key: true },
    );

    if (!ingredient) {
      return returnNotFound('Ingredient', validatedIngredientId);
    }

    if (String(ingredient.category) !== IngredientCategory.IMAGE) {
      throw new ValidationException('Only images can be set as logo or banner');
    }

    if (!ingredient.metadataId) {
      throw new ValidationException('Ingredient metadata not found');
    }

    const metadata = await this.metadataService.findOneSelect(
      { id: ingredient.metadataId },
      { id: true },
    );

    if (!metadata) {
      throw new ValidationException('Ingredient metadata not found');
    }

    // Where the file is stored is the ingredient's own key: with authorized
    // media delivery on, an image is stored under a fresh key, not its id.
    const sourceKey = resolveIngredientSourceKey(
      ingredient.s3Key,
      validatedIngredientId,
    );
    const kitSlot = resolveBrandKitSlot(
      validatedCategory,
      createFromIngredientDto.kitSlot,
    );

    const assetData = await this.assetsService.create({
      category: validatedCategory,
      kitSlot,
      // Pending until the copy is stored, so no brand read picks the row
      // while the slot's previous image is still the usable one.
      origin: ASSET_ORIGIN_GENERATION_PENDING,
      parentId: validatedParent,
      parentOrgId: organizationId,
      parentType: AssetParent.BRAND,
      userId,
    });
    const destinationKey = `ingredients/${categoryToPlural(validatedCategory)}/${assetData.id}`;

    try {
      const sourceMatch = sourceKey.match(INGREDIENT_PATH_PATTERN);
      const sourceType = sourceMatch ? sourceMatch[1] : undefined;
      const sourceKeyOnly = sourceMatch
        ? sourceMatch[2]
        : sourceKey.replace(INGREDIENT_PATH_PREFIX_PATTERN, '');

      await this.filesClientService.copyInS3(
        sourceKeyOnly,
        assetData.id.toString(),
        sourceType,
        categoryToPlural(validatedCategory),
      );
    } catch (error) {
      this.loggerService.error(`${url} - Failed to copy file from S3`, {
        destinationKey,
        error,
        sourceKey,
      });

      await this.assetsService.remove(assetData.id);

      throw new ValidationException(
        'Failed to copy ingredient file. The source file may not exist or there was an S3 error.',
      );
    }

    // Retire the slot's previous image only once the copy is stored and the
    // replacement is readable.
    await this.publishStoredAsset(assetData.id, organizationId);
    if (isBrandKitSlotCategory(validatedCategory) && kitSlot) {
      await this.assetsService.patchAll(
        {
          category: validatedCategory,
          id: { not: assetData.id },
          parentBrandId: validatedParent,
          parentType: AssetParent.BRAND,
          ...brandKitSlotWhere(validatedCategory, kitSlot),
        },
        { isDeleted: true },
      );
    }

    await this.invalidateBrandAssets(validatedParent);

    if (userId) {
      await this.publishAssetCompleted(assetData, userId);
      await this.websocketService.publishBrandRefresh(
        validatedParent.toString(),
        userId,
        {
          assetId: assetData.id.toString(),
          category: validatedCategory,
        },
      );
    }

    this.loggerService.log(`${url} completed`, {
      assetId: assetData.id,
      category: validatedCategory,
      ingredientId: validatedIngredientId,
    });

    return assetData;
  }

  /** The file is stored: clear the pending marker so brand reads can pick the row. */
  private async publishStoredAsset(
    assetId: string,
    organizationId: string,
  ): Promise<void> {
    await this.prisma.asset.updateMany({
      data: { origin: null },
      where: { id: assetId, isDeleted: false, parentOrgId: organizationId },
    });
  }

  private async invalidateBrandAssets(parentId: string): Promise<void> {
    await this.cacheService.invalidateByTags(BRAND_ASSET_CACHE_TAGS);
    await this.cacheService.del(`brand:${parentId}`);
  }

  private async publishAssetCompleted(
    assetData: AssetDocument,
    userId: string,
  ): Promise<void> {
    await this.websocketService.publishAssetStatus(
      assetData.id.toString(),
      'completed',
      userId,
      {
        assetId: assetData.id.toString(),
        category: assetData.category,
        parentId: getAssetParentId(assetData),
        parentType: assetData.parentType,
      },
    );
  }
}
