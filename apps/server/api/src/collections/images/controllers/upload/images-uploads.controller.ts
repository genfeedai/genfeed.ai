/**
 * Images Uploads Controller
 * Handles all image upload operations:
 * - Upload image files
 * - Upload NFT images
 * - Generate presigned URLs for direct S3 uploads
 * - Confirm completed uploads
 */

import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { PresignedUploadDto } from '@api/collections/images/dto/presigned-upload.dto';
import { UploadImageDto } from '@api/collections/images/dto/upload-image.dto';
import { UploadNftDto } from '@api/collections/images/dto/upload-nft.dto';
import { downloadNftImage } from '@api/collections/images/services/nft-image-download.util';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { UnclaimedAgentAccess } from '@api/helpers/guards/api-key/unclaimed-agent-access.decorator';
import { InputValidationUtil } from '@api/helpers/utils/input-validation/input-validation.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { SolanaService } from '@api/services/integrations/solana/solana.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PresignedUploadService } from '@api/services/uploads/presigned-upload.service';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  ApiKeyScope,
  AssetScope,
  categoryToPlural,
  FileInputType,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import type {
  IFileMetadata,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import {
  IngredientSerializer,
  IngredientUploadSerializer,
  PresignedUploadSerializer,
} from '@genfeedai/serializers';
import { ValidationConfigService } from '@libs/config/services/validation.config';
import { LoggerService } from '@libs/logger/logger.service';
import { resolveContainedPath } from '@libs/security';
import { createBadRequest } from '@libs/utils/error/create-bad-request.util';
import { getUserRoomName } from '@libs/websockets/room-name.util';
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { diskStorage } from 'multer';

const LARGE_MEDIA_BYTES = 1 * 1024 * 1024;
const IMAGE_UPLOAD_TMP_ROOT = path.join(tmpdir(), 'genfeed-image-uploads');

function imageUploadDiskStorage() {
  return diskStorage({
    destination: (_request, _file, callback) => {
      if (!existsSync(IMAGE_UPLOAD_TMP_ROOT)) {
        mkdirSync(IMAGE_UPLOAD_TMP_ROOT, { recursive: true });
      }
      callback(null, IMAGE_UPLOAD_TMP_ROOT);
    },
    filename: (_request, file, callback) => {
      const extension = path.extname(file.originalname || '').slice(0, 16);
      callback(null, `${randomUUID()}${extension}`);
    },
  });
}

function unlinkImageUploadTemp(filePath: string | undefined): void {
  if (!filePath) {
    return;
  }
  try {
    const containedPath = resolveContainedPath(
      IMAGE_UPLOAD_TMP_ROOT,
      filePath,
      createBadRequest,
    );
    if (existsSync(containedPath)) {
      unlinkSync(
        /* lgtm[js/path-injection] contained via resolveContainedPath */
        containedPath,
      );
    }
  } catch {
    // Temp cleanup must not mask the upload result.
  }
}

/**
 * ImagesUploadsController
 * Specialized controller for handling image upload operations
 * Supports multiple upload methods: direct file upload, NFT uploads, and presigned URLs
 */
@AutoSwagger()
@Controller('images')
export class ImagesUploadsController {
  private async transferUploadedMedia(params: {
    contentType: string;
    file: Express.Multer.File;
    folder: string;
    key: string;
  }): Promise<IFileMetadata> {
    const source = params.file.path
      ? createReadStream(
          /* lgtm[js/path-injection] contained via resolveContainedPath */
          resolveContainedPath(
            IMAGE_UPLOAD_TMP_ROOT,
            params.file.path,
            createBadRequest,
          ),
        )
      : params.file.buffer;

    if (!source) {
      throw new HttpException(
        {
          detail: 'File is required',
          title: 'File validation failed',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const isLargeMedia = params.file.size >= LARGE_MEDIA_BYTES;
    if (isLargeMedia) {
      const presigned = await this.filesClientService.getPresignedUploadUrl(
        params.key,
        params.folder,
        params.contentType,
      );
      if (presigned.uploadMethod !== 'POST_JSON') {
        await this.filesClientService.putStreamToUrl(
          presigned.uploadUrl,
          source,
          params.contentType,
        );
        const downloadUrl =
          await this.filesClientService.getPresignedDownloadUrlForObjectKey(
            presigned.s3Key,
          );
        return this.filesClientService.uploadToExistingObject(
          presigned.s3Key,
          params.folder,
          {
            type: FileInputType.URL,
            url: downloadUrl,
          },
        );
      }
    }

    return this.filesClientService.uploadStreamToS3(params.key, params.folder, {
      contentType: params.contentType,
      data: source,
      filename: params.file.originalname || 'upload',
    });
  }

  /**
   * Stores the file of a recorded upload and saves its keys on the record.
   * When storage fails, the record is marked failed, so the Library does not
   * show an upload that has no file.
   */
  private async storeUpload(
    ingredient: IngredientDocument,
    transfer: () => Promise<IFileMetadata>,
  ): Promise<void> {
    let uploaded: IFileMetadata;
    try {
      uploaded = await transfer();
    } catch (error: unknown) {
      await this.ingredientsService
        .patch(ingredient.id, { status: IngredientStatus.FAILED })
        .catch((patchError: unknown) =>
          this.loggerService.error(
            'Failed upload could not be marked as failed',
            patchError,
            { ingredientId: ingredient.id },
          ),
        );
      throw error;
    }
    if (!uploaded?.s3Key && !uploaded?.thumbnailKey) return;
    const storagePatch = {
      ...(uploaded.s3Key ? { s3Key: uploaded.s3Key } : {}),
      ...(uploaded.thumbnailKey ? { thumbnailKey: uploaded.thumbnailKey } : {}),
    };
    await this.ingredientsService.patch(ingredient.id, storagePatch);
    Object.assign(ingredient, storagePatch);
  }

  constructor(
    private readonly filesClientService: FilesClientService,
    private readonly loggerService: LoggerService,
    private readonly presignedUploadService: PresignedUploadService,
    private readonly sharedService: SharedService,
    private readonly solanaService: SolanaService,
    private readonly validationConfigService: ValidationConfigService,
    private readonly websocketService: NotificationsPublisherService,
    private readonly ingredientsService: IngredientsService,
  ) {}

  @RateLimit(RateLimitPresets.upload)
  @Post('upload')
  @RequiredScopes(ApiKeyScope.IMAGES_CREATE)
  @UnclaimedAgentAccess()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: 50 * 1024 * 1024, // 50MB max file size
      },
      storage: imageUploadDiskStorage(),
    }),
  )
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async upload(
    @Req() request: Request,
    @CurrentUser() user: User,
    @UploadedFile()
    file: Express.Multer.File,
    @Body() uploadDto: UploadImageDto,
  ): Promise<JsonApiSingleResponse> {
    const category = uploadDto.category;

    // Validate file based on category
    let allowedMimeTypes: string[];
    let allowedExtensions: string[];
    let extension = 'jpg';
    let contentType = 'image/jpeg';

    switch (category) {
      case IngredientCategory.VOICE:
      case IngredientCategory.MUSIC:
        allowedMimeTypes =
          this.validationConfigService.getAllowedAudioMimeTypes();
        allowedExtensions =
          this.validationConfigService.getAllowedAudioExtensions();
        extension = 'mp3';
        contentType = 'audio/mpeg';
        break;

      case IngredientCategory.VIDEO:
        allowedMimeTypes =
          this.validationConfigService.getAllowedVideoMimeTypes();
        allowedExtensions =
          this.validationConfigService.getAllowedVideoExtensions();
        extension = MetadataExtension.MP4;
        contentType = 'video/mp4';
        break;
      default:
        allowedMimeTypes =
          this.validationConfigService.getAllowedImageMimeTypes();
        allowedExtensions =
          this.validationConfigService.getAllowedImageExtensions();
        extension = 'jpg';
        contentType = 'image/jpeg';
        break;
    }

    const validatedFile = InputValidationUtil.validateFileUpload(file, 'file', {
      allowedExtensions,
      allowedMimeTypes,
      required: true,
      validationConfig: this.validationConfigService,
    });

    if (!validatedFile) {
      throw new HttpException(
        {
          detail: 'File is required',
          title: 'File validation failed',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const { ingredientData } = await this.sharedService.createMediaDocuments(
      user,
      {
        origin: IngredientOrigin.UPLOADED,
        category,
        extension,
        label: validatedFile.originalname,
        scope: AssetScope.USER,
        status: IngredientStatus.UPLOADED,
      },
    );

    const folder = categoryToPlural(category);
    const resolvedContentType = validatedFile.mimetype || contentType;

    try {
      await this.storeUpload(ingredientData, () =>
        this.transferUploadedMedia({
          contentType: resolvedContentType,
          file: validatedFile,
          folder,
          key: ingredientData.id,
        }),
      );
    } finally {
      unlinkImageUploadTemp(validatedFile.path);
    }

    return serializeSingle(request, IngredientUploadSerializer, ingredientData);
  }

  @RateLimit(RateLimitPresets.upload)
  @Post('upload/nft')
  @RequiredScopes(ApiKeyScope.IMAGES_CREATE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async uploadNFT(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() uploadNftDto: UploadNftDto,
  ): Promise<JsonApiSingleResponse> {
    const address = uploadNftDto.address;

    const nft = await this.solanaService.getNft(address);
    const { contentType, data } = await downloadNftImage(
      nft.image,
      this.validationConfigService.getMaxFileSize(),
    );

    const { ingredientData } = await this.sharedService.createMediaDocuments(
      user,
      {
        origin: IngredientOrigin.UPLOADED,
        category: IngredientCategory.IMAGE,
        extension: contentType.split('/').pop() || 'jpg',
        label: nft.name || address,
        scope: AssetScope.USER,
        status: IngredientStatus.UPLOADED,
      },
    );

    await this.storeUpload(ingredientData, () =>
      this.filesClientService.uploadToS3(ingredientData.id, 'images', {
        contentType,
        data,
        type: FileInputType.BUFFER,
      }),
    );

    return serializeSingle(request, IngredientUploadSerializer, ingredientData);
  }

  @RateLimit(RateLimitPresets.upload)
  @Post('upload/presigned')
  @RequiredScopes(ApiKeyScope.IMAGES_CREATE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async generatePresignedUrl(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() body: PresignedUploadDto,
  ): Promise<JsonApiSingleResponse> {
    // This route is gated by images:create, so it only issues image uploads.
    // Other categories go through their own routes and scopes.
    if (body.category && body.category !== IngredientCategory.IMAGE) {
      throw createBadRequest('This route only accepts image uploads');
    }

    const result = await this.presignedUploadService.getPresignedUploadUrl(
      user,
      body,
    );

    return serializeSingle(request, PresignedUploadSerializer, result);
  }

  @RateLimit(RateLimitPresets.upload)
  @Post('upload/confirm/:imageId')
  @RequiredScopes(ApiKeyScope.IMAGES_CREATE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async confirmUpload(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('imageId') imageId: string,
  ): Promise<JsonApiSingleResponse> {
    const ingredient = await this.presignedUploadService.confirmUpload(
      user,
      imageId,
    );

    // Emit websocket event for upload completion
    const websocketUrl = WebSocketPaths.image(ingredient.id.toString());
    await this.websocketService.publishVideoComplete(
      websocketUrl,
      // @ts-expect-error TS2345
      ingredient.id.toString(),
      user.id,
      getUserRoomName(user.id),
    );

    return serializeSingle(request, IngredientSerializer, ingredient);
  }
}
