import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ImagesService } from '@api/collections/images/services/images.service';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { returnNotFound } from '@api/helpers/utils/response/response.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { resolveIngredientProcessingUrl } from '@api/services/media-urls/processing-media-url.util';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  FileInputType,
  IngredientCategory,
  IngredientOrigin,
  IngredientRelationKind,
  IngredientStatus,
  MetadataExtension,
  TransformationCategory,
} from '@genfeedai/contracts';
import type { IResizeBodyParams } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

const LEGACY_CONTROLLER_NAME = 'ImagesTransformationsController';

@Traced()
@Injectable()
export class ImageResizeService {
  constructor(
    private readonly configService: ConfigService,
    private readonly filesClientService: FilesClientService,
    private readonly imagesService: ImagesService,
    private readonly loggerService: LoggerService,
    private readonly metadataService: MetadataService,
    private readonly sharedService: SharedService,
    @Optional()
    private readonly authorizedMediaUrls?: AuthorizedMediaUrlService,
  ) {}

  private processingMediaUrl(
    organizationId: string,
    ingredientId: string,
    category: string,
  ): Promise<string> {
    return resolveIngredientProcessingUrl(
      {
        authorizedMediaUrls: this.authorizedMediaUrls,
        configService: this.configService,
      },
      organizationId,
      ingredientId,
      category,
    );
  }

  async resizeImage(
    imageId: string,
    user: User,
    body: Partial<IResizeBodyParams>,
  ): Promise<IngredientDocument> {
    const url = `${LEGACY_CONTROLLER_NAME} resizeImage`;
    const image = await this.imagesService.findOne({
      id: imageId,
      organizationId: user.organizationId,
      isDeleted: false,
      userId: user.userId ?? user.id,
      ...brandRestrictionWhere(user),
    });

    if (!image) {
      return returnNotFound(LEGACY_CONTROLLER_NAME, imageId);
    }

    try {
      const { metadataData, ingredientData } =
        await this.sharedService.createMediaDocuments(user, {
          origin: IngredientOrigin.GENERATED,
          brandId: user.brandId,
          category: IngredientCategory.IMAGE,
          extension: MetadataExtension.JPG,
          organizationId: user.organizationId,
          parentId: imageId,
          relationKind: IngredientRelationKind.DERIVATIVE,
          status: IngredientStatus.PROCESSING,
        });

      const target = {
        height: body.height || 1920,
        width: body.width || 1080,
      };
      const imageUrl = await this.processingMediaUrl(
        user.organizationId,
        imageId,
        'images',
      );
      const resizedImage = await this.filesClientService.resizeImageFromUrl(
        imageUrl,
        target,
      );
      const uploadMeta = await this.filesClientService.uploadToS3(
        ingredientData.id.toString(),
        'images',
        {
          contentType: 'image/jpeg',
          data: resizedImage,
          type: FileInputType.BUFFER,
        },
      );

      await this.metadataService.patch(
        metadataData.id,
        new MetadataEntity({
          height: uploadMeta.height ?? target.height,
          size: uploadMeta.size ?? resizedImage.length,
          width: uploadMeta.width ?? target.width,
        }),
      );

      const updatedIngredient = await this.imagesService.patch(
        ingredientData.id,
        {
          s3Key:
            typeof uploadMeta.s3Key === 'string' ? uploadMeta.s3Key : undefined,
          ...(typeof uploadMeta.thumbnailKey === 'string'
            ? { thumbnailKey: uploadMeta.thumbnailKey }
            : {}),
          status: IngredientStatus.GENERATED,
          transformations: [TransformationCategory.RESIZED],
        },
      );

      return updatedIngredient || ingredientData;
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      throw error;
    }
  }
}
