import path from 'node:path';
import {
  MULTIPART_UPLOAD_LIMIT_BYTES,
  multipartUploadStorage,
  resolveMultipartPath,
  resolvePresignedDownloadKey,
  unlinkUploadedTemp,
} from '@files/controllers/files-storage.util';
import { SelfHostedBrowserRoute } from '@files/guards/files-service-key.guard';
import { S3Service } from '@files/services/s3/s3.service';
import {
  CDN_ROOT_UPLOAD_TYPES,
  UploadService,
} from '@files/services/upload/upload.service';
import { LoggerService } from '@libs/logger/logger.service';
import { resolveContainedObjectKey } from '@libs/security';
import { createBadRequest } from '@libs/utils/error/create-bad-request.util';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  Param,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';

@Controller('files')
export class FilesStorageController {
  constructor(
    private readonly logger: LoggerService,
    @Inject(S3Service) private readonly s3Service: S3Service,
    @Inject(UploadService) private readonly uploadService: UploadService,
  ) {}

  /** Delete one full storage key. Missing objects are treated as deleted. */
  @Post('delete')
  async deleteStoredObject(
    @Body() body: { storageKey?: string },
  ): Promise<{ deleted: true; storageKey: string }> {
    const storageKey = body.storageKey?.trim();
    if (!storageKey) {
      throw new HttpException('storageKey is required', HttpStatus.BAD_REQUEST);
    }

    await this.uploadService.deleteStoredObject(storageKey);
    return { deleted: true, storageKey };
  }

  /** Report whether one full storage key exists, without reading the object. */
  @Post('exists')
  async storedObjectExists(
    @Body() body: { storageKey?: string },
  ): Promise<{ exists: boolean; storageKey: string }> {
    const storageKey = body.storageKey?.trim();
    if (!storageKey) {
      throw new HttpException('storageKey is required', HttpStatus.BAD_REQUEST);
    }

    return {
      exists: await this.uploadService.storedObjectExists(storageKey),
      storageKey,
    };
  }

  /**
   * Upload file to S3 with metadata extraction and image processing.
   * On self-hosted installs the browser posts here directly (the API returns
   * this URL with `uploadMethod: 'POST_JSON'` instead of a presigned S3 URL).
   */
  @Post('upload')
  @SelfHostedBrowserRoute()
  async uploadFile(
    @Body()
    body: {
      key: string;
      type: string;
      source:
        | { type: 'file'; path: string }
        | { type: 'url'; url: string }
        | { type: 'base64'; data: string; contentType: string }
        | { type: 'buffer'; data: string; contentType: string }; // base64 encoded buffer
    },
  ) {
    try {
      const { key, type, source } = body;

      this.logger.log('Upload request received', {
        key,
        sourceType: source?.type,
        type,
        url: source?.type === 'url' ? source.url : undefined,
      });

      if (!key || !type || !source) {
        throw new HttpException(
          'key, type, and source are required',
          HttpStatus.BAD_REQUEST,
        );
      }

      // Validate URL if source type is 'url'
      if (source.type === 'url') {
        if (!source.url || typeof source.url !== 'string') {
          this.logger.error('Invalid URL source', {
            source,
            url: source.url,
            urlType: typeof source.url,
          });
          throw new HttpException(
            'url is required and must be a string when source type is "url"',
            HttpStatus.BAD_REQUEST,
          );
        }
        // Basic URL validation
        if (!URL.canParse(source.url)) {
          this.logger.error('Invalid URL format', { url: source.url });
          throw new HttpException(
            `Invalid URL: ${source.url}`,
            HttpStatus.BAD_REQUEST,
          );
        }
      }

      // Convert base64 buffer to Buffer if needed
      let processedSource:
        | { type: 'file'; path: string }
        | { type: 'url'; url: string }
        | { type: 'base64'; data: string; contentType: string }
        | { type: 'buffer'; data: Buffer; contentType: string };

      if (source.type === 'buffer') {
        processedSource = {
          contentType: source.contentType,
          data: Buffer.from(source.data, 'base64'),
          type: 'buffer',
        };
      } else {
        processedSource = source;
      }

      const result = await this.uploadService.uploadToS3(
        key,
        type,
        processedSource,
      );

      return result;
    } catch (error: unknown) {
      this.logger.error('Failed to upload file:', error);

      // Preserve HttpException status codes
      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        getErrorMessage(error, {
          emptyMessage: 'fallback',
          fallback: () => 'Failed to upload file',
        }),
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Stream a multipart file to disk, then upload from that path.
   * Avoids the JSON + base64 buffer path used by POST /files/upload.
   */
  @Post('upload/multipart')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MULTIPART_UPLOAD_LIMIT_BYTES },
      storage: multipartUploadStorage(),
    }),
  )
  async uploadMultipart(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { key?: string; type?: string; contentType?: string },
  ) {
    if (!file?.path || !body.key || !body.type) {
      unlinkUploadedTemp(file?.path);
      throw new HttpException(
        'key, type, and file are required',
        HttpStatus.BAD_REQUEST,
      );
    }

    let uploadPath = file.path;
    try {
      uploadPath = resolveMultipartPath(file, body.contentType);
      this.logger.log('Multipart upload request received', {
        contentType: file.mimetype || body.contentType,
        key: body.key,
        originalname: file.originalname,
        size: file.size,
        type: body.type,
      });

      return await this.uploadService.uploadToS3(body.key, body.type, {
        path: uploadPath,
        type: 'file',
      });
    } catch (error: unknown) {
      this.logger.error('Failed to upload multipart file:', error);

      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        getErrorMessage(error, {
          emptyMessage: 'fallback',
          fallback: () => 'Failed to upload file',
        }),
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    } finally {
      unlinkUploadedTemp(uploadPath);
      if (uploadPath !== file.path) {
        unlinkUploadedTemp(file.path);
      }
    }
  }

  /**
   * Download file from S3
   */
  @Get('download/:type/*key')
  async downloadFile(
    @Param('type') type: string,
    @Param('key') key: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      const keyString = typeof key === 'string' ? key : String(key);
      const s3Key = this.s3Service.generateS3Key(type, keyString);
      const stream = await this.s3Service.getFileStream(s3Key);

      const extension = path.extname(keyString).toLowerCase();
      let contentType = 'application/octet-stream';
      if (['.mp4', '.mov', '.avi', '.webm', '.mkv'].includes(extension)) {
        contentType = 'video/mp4';
      } else if (
        ['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(extension)
      ) {
        contentType = `image/${extension.substring(1)}`;
      } else if (['.mp3', '.wav', '.ogg'].includes(extension)) {
        contentType = 'audio/mpeg';
      }

      res.set({
        'Content-Disposition': `attachment; filename="${keyString}"`,
        'Content-Type': contentType,
      });

      return new StreamableFile(stream);
    } catch (error: unknown) {
      const errorMessage = getErrorMessage(error, {
        emptyMessage: 'fallback',
        fallback: () => 'Unknown error',
      });
      this.logger.error('Failed to download file', {
        error: errorMessage,
        key: typeof key === 'string' ? key : String(key),
        statusCode:
          (error as { statusCode?: number })?.statusCode ||
          (error as { status?: number })?.status,
        type,
      });
      throw new HttpException(
        getErrorMessage(error, {
          emptyMessage: 'fallback',
          fallback: () => 'Failed to download file',
        }),
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Copy file within S3
   */
  @Post('copy')
  async copyFile(
    @Body()
    body: {
      sourceKey: string;
      destinationKey: string;
      sourceType?: string;
      destinationType?: string;
    },
  ) {
    const { sourceKey, destinationKey, sourceType, destinationType } = body;

    if (!sourceKey || !destinationKey) {
      throw new HttpException(
        'sourceKey and destinationKey are required',
        HttpStatus.BAD_REQUEST,
      );
    }

    // Generate S3 keys: if types are provided, use generateS3Key; otherwise assume keys are already full S3 keys
    const finalSourceKey = sourceType
      ? this.s3Service.generateS3Key(sourceType, sourceKey)
      : sourceKey;

    // Logos, banners and references live at the CDN root, the key an upload
    // writes and the brand kit reads. Prefixing them with `ingredients/` left
    // a copied banner where no URL points (#12429).
    const finalDestinationKey = destinationType
      ? CDN_ROOT_UPLOAD_TYPES.has(destinationType)
        ? resolveContainedObjectKey(
            destinationType,
            destinationKey,
            createBadRequest,
          )
        : this.s3Service.generateS3Key(destinationType, destinationKey)
      : destinationKey;

    try {
      await this.s3Service.copyFile(finalSourceKey, finalDestinationKey);

      return {
        destinationKey: finalDestinationKey,
        publicUrl: this.s3Service.getPublicUrl(finalDestinationKey),
        sourceKey: finalSourceKey,
        success: true,
      };
    } catch (error: unknown) {
      const parsedError = error as {
        code?: string;
        status?: number;
        statusCode?: number;
        stack?: string;
      };
      const errorMessage = getErrorMessage(error, {
        emptyMessage: 'fallback',
        fallback: () => 'Unknown error',
      });

      const errorDetails = {
        code: parsedError?.code,
        destinationKey: finalDestinationKey,
        message: errorMessage,
        sourceKey: finalSourceKey,
        statusCode: parsedError?.status || parsedError?.statusCode,
      };

      this.logger.error(
        `Failed to copy file: ${errorMessage}`,
        parsedError?.stack || JSON.stringify(errorDetails),
      );

      throw new HttpException(errorMessage, HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  /**
   * Get presigned upload URL
   */
  @Post('presigned-upload')
  async getPresignedUploadUrl(
    @Body()
    body: {
      filename: string;
      contentType: string;
      type: string;
      contentLength?: number;
    },
  ) {
    if (
      body.contentLength !== undefined &&
      (!Number.isSafeInteger(body.contentLength) || body.contentLength <= 0)
    ) {
      throw new HttpException(
        'contentLength must be a positive integer',
        HttpStatus.BAD_REQUEST,
      );
    }

    try {
      const key = this.s3Service.generateS3Key(body.type, body.filename);

      const { uploadUrl, publicUrl } =
        await this.s3Service.getPresignedUploadUrl(
          key,
          body.contentType,
          3600, // 1 hour expiry
          body.contentLength,
        );

      return {
        expiresIn: 3600,
        key,
        publicUrl,
        uploadUrl,
      };
    } catch (error: unknown) {
      this.logger.error('Failed to generate presigned upload URL:', error);
      throw new HttpException(
        getErrorMessage(error, {
          emptyMessage: 'fallback',
          fallback: () => 'Failed to generate presigned upload URL',
        }),
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Get presigned download URL
   */
  @Post('presigned-download')
  async getPresignedDownloadUrlForObjectKey(
    @Body() body: { expiresInSeconds?: number; storageKey?: string },
  ) {
    const storageKey = body.storageKey;
    if (typeof storageKey !== 'string' || !storageKey.trim()) {
      throw new HttpException('storageKey is required', HttpStatus.BAD_REQUEST);
    }
    // Five minutes unless the caller asks for longer, never more than an hour.
    const requested = Number(body.expiresInSeconds);
    const expiresIn = Number.isFinite(requested)
      ? Math.min(Math.max(Math.floor(requested), 60), 3600)
      : 300;
    return {
      downloadUrl: await this.s3Service.getPresignedDownloadUrlForStoredKey(
        storageKey,
        expiresIn,
      ),
      expiresIn,
      key: storageKey,
    };
  }

  /** Re-sign presigned URLs this bucket issued; any other value is returned as is. */
  @Post('presigned-download/refresh')
  async refreshPresignedDownloadUrls(
    @Body() body: { expiresInSeconds?: number; urls?: unknown },
  ) {
    const urls = Array.isArray(body.urls)
      ? body.urls.filter((url): url is string => typeof url === 'string')
      : [];
    if (urls.length === 0 || urls.length > 50) {
      throw new HttpException(
        'urls must hold 1 to 50 strings',
        HttpStatus.BAD_REQUEST,
      );
    }
    const requested = Number(body.expiresInSeconds);
    const expiresIn = Number.isFinite(requested)
      ? Math.min(Math.max(Math.floor(requested), 60), 3600)
      : 300;
    return {
      expiresIn,
      urls: await Promise.all(
        urls.map((url) =>
          this.s3Service.refreshPresignedDownloadUrl(url, expiresIn),
        ),
      ),
    };
  }

  @Get('presigned-download/:type/*key')
  async getPresignedDownloadUrl(
    @Param('type') type: string,
    @Param('key') key: string,
  ) {
    try {
      const s3Key = resolvePresignedDownloadKey(
        type,
        key,
        this.s3Service.generateS3Key.bind(this.s3Service),
      );
      const downloadUrl = await this.s3Service.getPresignedDownloadUrl(
        s3Key,
        3600,
      );

      return {
        downloadUrl,
        expiresIn: 3600,
        key: s3Key,
      };
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to generate presigned download URL:', error);
      throw new HttpException(
        getErrorMessage(error, {
          emptyMessage: 'fallback',
          fallback: () => 'Failed to generate presigned download URL',
        }),
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
