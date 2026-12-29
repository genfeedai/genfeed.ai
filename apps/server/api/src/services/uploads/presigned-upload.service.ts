import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { DIRECT_UPLOAD_WINDOW_SECONDS } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { type IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { CategoryPrismaUtil } from '@api/helpers/utils/category-prisma/category-prisma.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { detectImageExtension } from '@api/services/uploads/image-signature.util';
import {
  assertPresignedUploadAllowed,
  isAudioCategory,
  isImageOrVideoCategory,
  resolveDirectUploadCategory,
  resolveUploadMaxBytes,
} from '@api/services/uploads/presigned-upload-policy.util';
import { resolveUploadExtension } from '@api/services/uploads/upload-extension.util';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { isCloudDeployment, isSelfHostedDeployment } from '@genfeedai/config';
import {
  AssetScope,
  categoryToPlural,
  FileInputType,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  normalizeCategory,
} from '@genfeedai/contracts';
import type { IFileMetadata } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

export interface PresignedUploadOptions {
  /** Trusted internal callers (for example clip sources) may raise the cap. */
  maxBytes?: number;
}

/**
 * Image types an author may publish into an article, by the content type that
 * was signed into the upload URL. Anything else (video, audio, SVG) is refused.
 */
const PUBLIC_IMAGE_EXTENSION_BY_MIME_TYPE: Readonly<Record<string, string>> = {
  'image/gif': 'gif',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** A public article image is a cover or an inline picture, not a download. */
const PUBLIC_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_SIGNATURE_TIMEOUT_MS = 10_000;
const STORED_SIZE_TIMEOUT_MS = 10_000;
/** `Content-Range: bytes 0-0/12345` */
const CONTENT_RANGE_TOTAL_PATTERN = /\/(\d+)$/;

export interface StoredVideoInput {
  brandId?: string;
  contentType: string;
  durationSeconds?: number;
  label: string;
  s3Key: string;
}

export interface PublicImageUpload {
  ingredient: IngredientDocument;
  /** Permanent, unsigned URL under the public CDN tree. */
  publicUrl: string;
}

const MISSING_OBJECT_MESSAGE_PATTERN = /status code 404/i;

/**
 * The files service could not find the stored object. It answers 404; an older
 * files deployment wrapped the same miss as a 400 that names the 404.
 */
function isStoredObjectMissing(error: unknown): boolean {
  const response = (
    error as {
      response?: { data?: { message?: unknown }; status?: unknown };
    } | null
  )?.response;
  if (response?.status === HttpStatus.NOT_FOUND) return true;
  const message = response?.data?.message;
  return (
    typeof message === 'string' && MISSING_OBJECT_MESSAGE_PATTERN.test(message)
  );
}

@Traced()
@Injectable()
export class PresignedUploadService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly filesClientService: FilesClientService,
    private readonly sharedService: SharedService,
    private readonly ingredientsService: IngredientsService,
    private readonly metadataService: MetadataService,
    private readonly loggerService: LoggerService,
    private readonly configService: ConfigService,
  ) {}

  async getPresignedUploadUrl(
    user: User,
    body: {
      filename: string;
      contentType: string;
      category?: IngredientCategory;
      /** Who can see it; the brand when left out. */
      scope?: AssetScope;
      /** Exact size in bytes; checked against the cap and signed into the URL. */
      sizeBytes?: number;
    },
    options: PresignedUploadOptions = {},
  ): Promise<{
    id: string;
    uploadUrl: string;
    publicUrl: string;
    s3Key: string;
    expiresIn: number;
    uploadMethod: 'POST_JSON' | 'PUT';
  }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const category = resolveDirectUploadCategory(
      body.category,
      body.contentType,
    );
    // Reject before any ingredient exists or any grant is signed.
    const contentType = assertPresignedUploadAllowed({
      category,
      contentType: body.contentType,
      maxBytesOverride: options.maxBytes,
      sizeBytes: body.sizeBytes,
    });
    const fileExtension = resolveUploadExtension(contentType, body.filename);

    // Pre-create the ingredient document with pending status
    const { ingredientData } = await this.sharedService.createMediaDocuments(
      user,
      {
        origin: IngredientOrigin.UPLOADED,
        category: CategoryPrismaUtil.toIngredientCategory(category),
        extension: fileExtension,
        label: body.filename,
        scope: body.scope,
        status: IngredientStatus.PROCESSING,
      },
    );

    this.loggerService.log(`${url} created ingredient`, {
      brandId: ingredientData.brandId,
      category: ingredientData.category,
      id: ingredientData.id,
      status: ingredientData.status,
      userId: ingredientData.userId,
    });

    const ingredientId = ingredientData.id.toString();
    const key =
      isSelfHostedDeployment() ||
      !this.configService.isAuthorizedMediaDeliveryEnabled
        ? ingredientId
        : randomUUID();

    // Get presigned URL from AWS service
    const presigned = await this.filesClientService.getPresignedUploadUrl(
      key,
      categoryToPlural(category),
      contentType,
      resolveUploadMaxBytes(category, options.maxBytes),
      body.sizeBytes,
    );

    if (!presigned.s3Key?.trim()) {
      throw new HttpException(
        'Files service returned no storage key',
        HttpStatus.BAD_GATEWAY,
      );
    }

    // The allowlist-checked type is the ingredient's media type; consumers such
    // as the clip source check read it instead of re-deriving it from the key.
    await this.ingredientsService.patch(ingredientId, {
      mimeType: contentType,
      s3Key: presigned.s3Key,
    });

    return {
      expiresIn: DIRECT_UPLOAD_WINDOW_SECONDS,
      id: ingredientData.id.toString(),
      publicUrl: presigned.publicUrl,
      s3Key: presigned.s3Key,
      uploadMethod: presigned.uploadMethod ?? 'PUT',
      uploadUrl: presigned.uploadUrl,
    };
  }

  /**
   * Records a video that is already in storage as the caller's upload, for
   * example one a visitor uploaded before they had an account. The file is
   * neither copied nor deleted, so a failure here never costs the caller it.
   */
  async registerStoredVideo(
    user: User,
    input: StoredVideoInput,
  ): Promise<IngredientDocument> {
    const size = await this.readStoredSize(input.s3Key);
    const { ingredientData } = await this.sharedService.createMediaDocuments(
      // Without a brand the record is shared by the organization. The member's
      // current brand must not be filled in: the caller did not choose it.
      { ...user, brandId: input.brandId ?? '' },
      {
        brandId: input.brandId,
        category: IngredientCategory.VIDEO,
        duration: input.durationSeconds,
        extension: resolveUploadExtension(input.contentType, input.label),
        label: input.label,
        origin: IngredientOrigin.UPLOADED,
        size,
        status: IngredientStatus.PROCESSING,
      },
    );
    const id = ingredientData.id.toString();
    try {
      return await this.ingredientsService.patch(id, {
        mimeType: input.contentType,
        s3Key: input.s3Key,
        status: IngredientStatus.UPLOADED,
      });
    } catch (error: unknown) {
      await this.patchFailed(id);
      throw error;
    }
  }

  /** The upload ceiling counts bytes, so a file of unknown size is refused. */
  private async readStoredSize(s3Key: string): Promise<number> {
    const url =
      await this.filesClientService.getPresignedDownloadUrlForObjectKey(s3Key);
    const response = await fetch(url, {
      headers: { Range: 'bytes=0-0' },
      signal: AbortSignal.timeout(STORED_SIZE_TIMEOUT_MS),
    });
    await response.body?.cancel();
    const total = CONTENT_RANGE_TOTAL_PATTERN.exec(
      response.headers.get('content-range') ?? '',
    )?.[1];
    if (!response.ok || !total) {
      throw new Error('The size of the stored file could not be read.');
    }
    return Number(total);
  }

  async confirmUpload(
    user: User,
    id: string,
    options: PresignedUploadOptions = {},
  ): Promise<IngredientDocument> {
    return this.confirmPendingUpload(
      await this.findPendingUpload(user, id),
      options,
    );
  }

  private async confirmPendingUpload(
    ingredient: IngredientDocument,
    options: PresignedUploadOptions,
  ): Promise<IngredientDocument> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);
    const id = ingredient.id.toString();

    // Extract metadata from the uploaded file
    // Use the same workflow as AI-generated content
    // ingredient.category is Prisma SCREAMING_SNAKE (e.g. 'VIDEO'); the S3
    // folder convention is lowercase plural (e.g. 'videos').
    const category = normalizeCategory(
      ingredient.category || IngredientCategory.IMAGE,
    );
    const s3Type = categoryToPlural(category);
    const s3Key = ingredient.s3Key;
    const keyPrefix = `ingredients/${s3Type}/`;
    if (!s3Key?.startsWith(keyPrefix) || s3Key === keyPrefix) {
      await this.ingredientsService.patch(id, {
        status: IngredientStatus.FAILED,
      });
      throw new HttpException(
        'The pending upload has no valid stored object key',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    let uploadMeta: IFileMetadata | undefined;
    try {
      // Get presigned download URL
      const downloadUrl =
        await this.filesClientService.getPresignedDownloadUrlForObjectKey(
          s3Key,
        );

      // Re-process the file through uploadToS3 to extract metadata
      // This uses the same workflow as AI-generated images/videos
      uploadMeta = await this.filesClientService.uploadToExistingObject(
        s3Key,
        s3Type,
        {
          type: FileInputType.URL,
          url: downloadUrl,
        },
      );
    } catch (error: unknown) {
      if (isStoredObjectMissing(error)) {
        // Nothing is stored under the key, so there is nothing to read or
        // delete. The ingredient fails and the caller uploads a new file.
        this.loggerService.warn(`${url} stored object was not found`);
        await this.patchFailed(id);
        throw new HttpException(
          {
            detail:
              'The uploaded file was not found in storage. Upload it again, then complete the upload.',
            title: 'Uploaded file not found',
          },
          HttpStatus.NOT_FOUND,
        );
      }
      this.loggerService.error(`${url} failed to extract metadata`, undefined, {
        error: {
          message: (error as Error)?.message,
          name: (error as Error)?.name,
          stack: (error as Error)?.stack,
        },
      });
      await this.rejectUpload(id, s3Key);
      throw new HttpException(
        {
          detail:
            'The uploaded file could not be read as valid media. Upload a supported, uncorrupted file.',
          title: 'Upload could not be processed',
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    if (
      !uploadMeta ||
      (isImageOrVideoCategory(category) &&
        !(Number(uploadMeta.width) > 0 && Number(uploadMeta.height) > 0)) ||
      (isAudioCategory(category) && uploadMeta.hasAudio !== true)
    ) {
      this.loggerService.error(`${url} extracted no usable metadata`);
      await this.rejectUpload(id, s3Key, uploadMeta?.thumbnailKey);
      throw new HttpException(
        {
          detail: isAudioCategory(category)
            ? 'The uploaded file has no readable audio.'
            : 'The uploaded file has no readable dimensions.',
          title: 'Upload could not be processed',
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    // Backstop for uploads whose declared size was never signed into the URL.
    const maxBytes = resolveUploadMaxBytes(category, options.maxBytes);
    if (
      maxBytes !== undefined &&
      typeof uploadMeta.size === 'number' &&
      uploadMeta.size > maxBytes
    ) {
      await this.rejectUpload(id, s3Key, uploadMeta.thumbnailKey);
      throw new HttpException(
        {
          detail: `The uploaded file exceeds the ${maxBytes} byte limit.`,
          title: 'Upload too large',
        },
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    }

    // Update metadata document with extracted dimensions
    if (ingredient.metadataId) {
      await this.metadataService.patch(ingredient.metadataId, {
        duration: uploadMeta.duration,
        hasAudio: uploadMeta.hasAudio,
        height: uploadMeta.height,
        size: uploadMeta.size,
        width: uploadMeta.width,
      });
    }

    this.loggerService.log(`${url} metadata extracted`, uploadMeta);

    // Update status to uploaded
    return await this.ingredientsService.patch(id, {
      s3Key,
      status: IngredientStatus.UPLOADED,
      ...(uploadMeta.thumbnailKey
        ? { thumbnailKey: uploadMeta.thumbnailKey }
        : {}),
    });
  }

  /**
   * Confirms an image upload and copies it to a permanent public CDN path, so
   * an article can name it in `<img src>` or `coverImageUrl`. Ingredient media
   * is delivered through short-lived signed URLs and the article sanitizer
   * drops `data:` and SVG, so this is the only way an article gets its own
   * image.
   *
   * Only the upload the caller just made can be published: the pending
   * ingredient is looked up by the caller's organization and user, so another
   * tenant's asset, an asset already in the Library and a private asset can
   * never reach the public path. Nothing is copied unless every check passed.
   */
  async confirmPublicImageUpload(
    user: User,
    id: string,
    options: PresignedUploadOptions = {},
  ): Promise<PublicImageUpload> {
    if (!isCloudDeployment()) {
      throw new HttpException(
        {
          detail:
            'Public article images need the Genfeed public CDN, which a self-hosted deployment does not have.',
          title: 'Public images unavailable',
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const pending = await this.findPendingUpload(user, id);
    const extension =
      normalizeCategory(pending.category || IngredientCategory.IMAGE) ===
      IngredientCategory.IMAGE
        ? PUBLIC_IMAGE_EXTENSION_BY_MIME_TYPE[
            (pending.mimeType ?? '').trim().toLowerCase()
          ]
        : undefined;
    if (!extension) {
      throw new HttpException(
        {
          detail:
            'Only PNG, JPEG, WebP and GIF images can be published for an article.',
          title: 'Image type not allowed',
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    // The declared type was signed into the upload URL, but the bytes are the
    // caller's. A file that is not the image it says it is never goes public.
    if (!(await this.hasImageSignature(pending, extension))) {
      await this.rejectUpload(id, pending.s3Key ?? '');
      throw new HttpException(
        {
          detail: 'The uploaded file is not the image type it was declared as.',
          title: 'Image type mismatch',
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const ingredient = await this.confirmPendingUpload(pending, {
      ...options,
      maxBytes: Math.min(
        options.maxBytes ?? PUBLIC_IMAGE_MAX_BYTES,
        PUBLIC_IMAGE_MAX_BYTES,
      ),
    });
    const sourceKey = ingredient.s3Key;
    if (!sourceKey) {
      throw new HttpException(
        'The confirmed upload has no stored object key',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const destinationKey = `assets/articles/${user.organizationId}/${ingredient.id}.${extension}`;
    let publicUrl: string | undefined;
    try {
      publicUrl = await this.filesClientService.copyInS3(
        sourceKey,
        destinationKey,
      );
    } catch (error: unknown) {
      // Confirming already moved the upload out of PROCESSING; put it back so
      // the same call can be repeated instead of leaving an unpublishable asset.
      await this.ingredientsService.patch(id, {
        status: IngredientStatus.PROCESSING,
      });
      throw error;
    }
    if (!publicUrl) {
      throw new HttpException(
        'The files service returned no public URL for the copied image',
        HttpStatus.BAD_GATEWAY,
      );
    }
    this.loggerService.log(
      `${this.constructorName} published upload ${ingredient.id} for articles`,
      { destinationKey, organizationId: user.organizationId },
    );

    return { ingredient, publicUrl };
  }

  /** Reads the first bytes of the stored object and checks its magic number. */
  private async hasImageSignature(
    pending: IngredientDocument,
    extension: string,
  ): Promise<boolean> {
    if (!pending.s3Key) {
      return false;
    }
    try {
      const downloadUrl =
        await this.filesClientService.getPresignedDownloadUrlForObjectKey(
          pending.s3Key,
        );
      const response = await fetch(downloadUrl, {
        headers: { Range: 'bytes=0-15' },
        signal: AbortSignal.timeout(IMAGE_SIGNATURE_TIMEOUT_MS),
      });
      if (!response.ok) {
        return false;
      }
      const head = new Uint8Array(await response.arrayBuffer()).subarray(0, 16);
      return detectImageExtension(head) === extension;
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName} could not read the upload to check its type`,
        error,
      );
      return false;
    }
  }

  private async findPendingUpload(
    user: User,
    id: string,
  ): Promise<IngredientDocument> {
    const ingredient = await this.ingredientsService.findOne(
      {
        id: id,
        isDeleted: false,
        organizationId: user.organizationId,
        status: IngredientStatus.PROCESSING,
        userId: user.userId ?? user.id,
      },
      [{ path: 'metadata' }],
    );

    if (!ingredient) {
      throw new HttpException(
        {
          detail: 'No pending upload found with this ID',
          title: 'Upload not found',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    return ingredient;
  }

  /** Marks a rejected upload failed and removes the stored object best-effort. */
  private async patchFailed(id: string): Promise<void> {
    try {
      await this.ingredientsService.patch(id, {
        status: IngredientStatus.FAILED,
      });
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName} failed to mark upload ${id} failed`,
        error,
      );
    }
  }

  private async rejectUpload(
    id: string,
    s3Key: string,
    thumbnailKey?: string,
  ): Promise<void> {
    await this.patchFailed(id);
    const keysToDelete = [s3Key, thumbnailKey].filter((key): key is string =>
      Boolean(key),
    );
    await Promise.all(
      keysToDelete.map(async (key) => {
        try {
          await this.filesClientService.deleteStoredObject(key);
        } catch {
          // FilesClientService already logged the failure; the ingredient is FAILED.
        }
      }),
    );
  }
}
