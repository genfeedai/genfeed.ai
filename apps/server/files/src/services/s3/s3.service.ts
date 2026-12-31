import * as fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ConfigService } from '@files/config/config.service';
import { DEFAULT_DOWNLOAD_MAX_BYTES } from '@files/constants/download.constants';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import { readRefreshableKeyFromPresignedUrl } from '@files/services/s3/presigned-url-key.util';
import { YOUTUBE_DOWNLOAD_REFUSAL } from '@genfeedai/contracts/interfaces';
import { isYouTubeSourceUrl } from '@genfeedai/helpers/utm/youtube-url.helper';
import {
  assertSafeObjectKey,
  resolveContainedObjectKey,
  resolveContainedPath,
} from '@libs/security';
import { safeFetch } from '@libs/security/destination-guard';
import { assertStoredObjectKey } from '@libs/security/stored-object-key';
import { createBadRequest } from '@libs/utils/error/create-bad-request.util';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable, Logger } from '@nestjs/common';

const HTTP_STATUS_CODE_PATTERN = /:\s(\d+)/;

/** Minimal shape covering AWS SDK S3 errors */
interface S3Error extends Error {
  code?: string;
  $metadata?: { httpStatusCode?: number };
  statusCode?: number;
}

const MAX_DOWNLOAD_ERROR_BYTES = 64 * 1024;
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;
const DOWNLOAD_ERROR_BODY_TIMEOUT_MS = 10_000;
const DEFAULT_IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
export const REVALIDATING_CACHE_CONTROL = 'public, max-age=60, must-revalidate';

function asNodeReadable(body: unknown, emptyMessage: string): Readable {
  if (body instanceof Readable) {
    return body;
  }

  if (body && typeof body === 'object' && 'getReader' in body) {
    return Readable.fromWeb(body as NodeWebReadableStream<Uint8Array>);
  }

  throw new Error(emptyMessage);
}

@Injectable()
export class S3Service {
  private readonly logger = new Logger(S3Service.name);
  private readonly s3Client: S3Client;
  private readonly bucket: string;

  constructor(private configService: ConfigService) {
    this.s3Client = new S3Client({
      credentials: {
        accessKeyId: this.configService.get('AWS_ACCESS_KEY_ID') || '',
        secretAccessKey: this.configService.get('AWS_SECRET_ACCESS_KEY') || '',
      },
      region: this.configService.get('AWS_REGION') || 'us-west-1',
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });

    this.bucket = this.configService.get('AWS_S3_BUCKET') || 'cdn.genfeed.ai';
  }

  async uploadFile(
    key: string,
    filePath: string,
    contentType?: string,
    cacheControl?: string,
  ): Promise<{ Location: string; ETag: string; Key: string }> {
    const safeKey = assertSafeObjectKey(key, createBadRequest);
    const containedFilePath = resolveContainedPath(
      FILES_TMP_ROOT,
      filePath,
      createBadRequest,
    );
    const fileStream = fs.createReadStream(containedFilePath);

    try {
      const upload = new Upload({
        client: this.s3Client,
        params: {
          Body: fileStream,
          Bucket: this.bucket,
          CacheControl: cacheControl ?? DEFAULT_IMMUTABLE_CACHE_CONTROL,
          ContentType: contentType || 'video/mp4',
          Key: safeKey,
        },
      });

      const result = await upload.done();
      const location = this.getPublicUrl(safeKey);
      this.logger.log(`File uploaded successfully to ${location}`, {
        bucket: this.bucket,
        contentType: contentType || 'video/mp4',
        key: safeKey,
      });
      return {
        ETag: result.ETag || '',
        Key: safeKey,
        Location: location,
      };
    } catch (error: unknown) {
      this.logger.error(
        `Failed to upload file to S3: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  async uploadBuffer(
    key: string,
    buffer: Buffer,
    contentType?: string,
    cacheControl?: string,
  ): Promise<{ Location: string; ETag: string; Key: string }> {
    const safeKey = assertSafeObjectKey(key, createBadRequest);
    const startTime = Date.now();
    const bufferSizeMB = (buffer.length / (1024 * 1024)).toFixed(2);

    this.logger.log(`Starting S3 buffer upload`, {
      bucket: this.bucket,
      bufferSize: `${bufferSizeMB} MB`,
      bufferSizeBytes: buffer.length,
      contentType: contentType || 'application/octet-stream',
      key: safeKey,
    });

    try {
      const command = new PutObjectCommand({
        Body: buffer,
        Bucket: this.bucket,
        CacheControl: cacheControl ?? DEFAULT_IMMUTABLE_CACHE_CONTROL,
        ContentLength: buffer.length,
        ContentType: contentType || 'application/octet-stream',
        Key: safeKey,
      });

      const s3StartTime = Date.now();
      const result = await this.s3Client.send(command);
      const s3Duration = Date.now() - s3StartTime;

      const location = this.getPublicUrl(safeKey);
      const totalDuration = Date.now() - startTime;

      this.logger.log(`Buffer uploaded successfully to S3`, {
        bufferSize: `${bufferSizeMB} MB`,
        bufferSizeBytes: buffer.length,
        contentType: contentType || 'application/octet-stream',
        etag: result.ETag,
        key: safeKey,
        location,
        s3UploadDuration: `${s3Duration}ms`,
        totalDuration: `${totalDuration}ms`,
        uploadSpeed: `${(buffer.length / (1024 * 1024) / (totalDuration / 1000)).toFixed(2)} MB/s`,
      });

      return {
        ETag: result.ETag || '',
        Key: safeKey,
        Location: location,
      };
    } catch (error: unknown) {
      const totalDuration = Date.now() - startTime;
      const s3Err = error as S3Error;
      this.logger.error(`Failed to upload buffer to S3`, {
        bufferSize: `${bufferSizeMB} MB`,
        bufferSizeBytes: buffer.length,
        contentType: contentType || 'application/octet-stream',
        duration: `${totalDuration}ms`,
        error: getErrorMessage(error),
        errorCode: s3Err?.name || s3Err?.code,
        key,
        statusCode: s3Err?.$metadata?.httpStatusCode,
      });
      throw error;
    }
  }

  async downloadFile(key: string, localPath: string): Promise<void> {
    const safeKey = assertSafeObjectKey(key, createBadRequest);
    const containedLocalPath = resolveContainedPath(
      FILES_TMP_ROOT,
      localPath,
      createBadRequest,
    );
    try {
      const command = new GetObjectCommand({
        Bucket: this.bucket,
        Key: safeKey,
      });
      const response = await this.s3Client.send(command);

      const dir = path.dirname(containedLocalPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      const stream = asNodeReadable(
        response.Body,
        `Empty response body for s3://${this.bucket}/${safeKey}`,
      );
      await pipeline(stream, fs.createWriteStream(containedLocalPath));
      this.logger.log(`File downloaded successfully to ${containedLocalPath}`);
    } catch (error: unknown) {
      this.logger.error(
        `Failed to download file from S3: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  async downloadFromUrl(
    url: string,
    localPath: string,
    maxBytes?: number,
  ): Promise<void> {
    const containedLocalPath = resolveContainedPath(
      FILES_TMP_ROOT,
      localPath,
      createBadRequest,
    );
    const limitBytes = maxBytes ?? DEFAULT_DOWNLOAD_MAX_BYTES;
    let hasPartialFile = false;
    try {
      if (isYouTubeSourceUrl(url)) {
        throw new Error(YOUTUBE_DOWNLOAD_REFUSAL);
      }
      // This helper accepts caller-supplied media URLs, not a configured
      // storage service origin. Keep the public-network policy fail-closed.
      const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
      const response = await safeFetch(url, { signal });
      if (!response.ok) {
        if (maxBytes !== undefined) {
          if (response.body)
            asNodeReadable(response.body, 'Empty download body').destroy();
          throw new Error(`Media download failed (${response.status})`);
        }
        const errorText = await this.readDownloadErrorBody(response).catch(
          () => response.statusText,
        );

        // Parse error response if it's JSON
        let errorMessage = errorText;
        try {
          const errorJson = JSON.parse(errorText);
          if (errorJson.errors?.[0]?.detail) {
            errorMessage = errorJson.errors[0].detail;
          } else if (errorJson.message) {
            errorMessage = errorJson.message;
          }
        } catch {
          // Not JSON, use text as-is
        }

        throw new Error(
          `Failed to download from ${url}: ${response.status} ${response.statusText} - ${errorMessage}`,
        );
      }

      const stream = asNodeReadable(
        response.body,
        `Empty response body for ${url}`,
      );
      if (Number(response.headers.get('content-length')) > limitBytes) {
        stream.destroy();
        throw new Error('Media download exceeds size limit');
      }
      const dir = path.dirname(containedLocalPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      hasPartialFile = true;
      let sizeBytes = 0;
      const byteCap = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          sizeBytes += chunk.byteLength;
          callback(
            sizeBytes > limitBytes
              ? new Error('Media download exceeds size limit')
              : null,
            chunk,
          );
        },
      });
      await pipeline(
        stream,
        byteCap,
        fs.createWriteStream(containedLocalPath),
        { signal },
      );
      this.logger.log(`File downloaded from URL to ${containedLocalPath}`);
    } catch (error: unknown) {
      if (hasPartialFile) {
        await fs.promises.unlink(containedLocalPath).catch(() => undefined);
      }
      this.logger.error('Failed to download file from URL', {
        error: getErrorMessage(error) || 'Unknown error',
        statusCode: getErrorMessage(error)?.match(
          HTTP_STATUS_CODE_PATTERN,
        )?.[1],
        url,
      });
      throw error;
    }
  }

  private async readDownloadErrorBody(response: Response): Promise<string> {
    if (!response.body) return '';
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(
        () => reject(new Error('Download error response timed out')),
        DOWNLOAD_ERROR_BODY_TIMEOUT_MS,
      );
    });
    let bytes = 0;
    let text = '';
    let complete = false;
    try {
      for (;;) {
        const { done, value } = await Promise.race([reader.read(), expired]);
        if (done) {
          complete = true;
          return text + decoder.decode();
        }
        bytes += value.byteLength;
        if (bytes > MAX_DOWNLOAD_ERROR_BYTES)
          throw new Error('Download error response exceeds size limit');
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      if (timeout) clearTimeout(timeout);
      try {
        if (!complete) void reader.cancel().catch(() => undefined);
      } finally {
        reader.releaseLock();
      }
    }
  }

  async deleteFile(key: string): Promise<void> {
    const safeKey = assertSafeObjectKey(key, createBadRequest);
    try {
      const command = new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: safeKey,
      });
      await this.s3Client.send(command);
      this.logger.log(`File deleted successfully: ${safeKey}`);
    } catch (error: unknown) {
      this.logger.error(
        `Failed to delete file from S3: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  async getPresignedUploadUrl(
    key: string,
    contentType: string = 'application/octet-stream',
    expiresIn: number = 3600,
    contentLength?: number,
  ): Promise<{ uploadUrl: string; publicUrl: string }> {
    const safeKey = assertSafeObjectKey(key, createBadRequest);
    try {
      const command = new PutObjectCommand({
        Bucket: this.bucket,
        // Signed into the URL: S3 rejects a PUT whose body length differs.
        ...(contentLength !== undefined
          ? { ContentLength: contentLength }
          : {}),
        ContentType: contentType,
        Key: safeKey,
      });

      const uploadUrl = await getSignedUrl(this.s3Client, command, {
        expiresIn,
        // The presigner leaves content-type unsigned by default, which would
        // let a client request an allowed type and PUT any other. Content-Length
        // is already signed whenever it is set on the command.
        signableHeaders: new Set(['content-type']),
      });

      const publicUrl = this.getPublicUrl(safeKey);

      this.logger.log(`Generated presigned upload URL for ${safeKey}`);
      return { publicUrl, uploadUrl };
    } catch (error: unknown) {
      this.logger.error(
        `Failed to generate presigned URL: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  /** Internal canonical-key boundary: literal percent escapes are object identity. */
  async getPresignedDownloadUrlForStoredKey(
    key: string,
    expiresIn = 300,
  ): Promise<string> {
    assertStoredObjectKey(key, createBadRequest);
    return getSignedUrl(
      this.s3Client,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn },
    );
  }

  /**
   * Signs a fresh URL for a presigned URL this bucket issued earlier, so a
   * result held past the first URL's life stays readable. A URL that is not
   * one of ours is returned unchanged.
   */
  async refreshPresignedDownloadUrl(
    url: string,
    expiresIn = 300,
  ): Promise<string> {
    const key = readRefreshableKeyFromPresignedUrl(url, this.bucket);
    return key ? this.getPresignedDownloadUrlForStoredKey(key, expiresIn) : url;
  }

  async getPresignedDownloadUrl(
    key: string,
    expiresIn: number = 3600,
  ): Promise<string> {
    const safeKey = assertSafeObjectKey(key, createBadRequest);
    try {
      const command = new GetObjectCommand({
        Bucket: this.bucket,
        Key: safeKey,
      });

      const downloadUrl = await getSignedUrl(this.s3Client, command, {
        expiresIn,
      });

      this.logger.log(`Generated presigned download URL for ${safeKey}`);
      return downloadUrl;
    } catch (error: unknown) {
      this.logger.error(
        `Failed to generate presigned download URL: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  /**
   * Key outside the `ingredients/` namespace for an object one job run owns
   * outright, so its cleanup can never reach a user's own asset.
   */
  generateRunScopedKey(scope: string, path: string): string {
    return resolveContainedObjectKey(scope, path, createBadRequest);
  }

  generateS3Key(type: string, id: string): string {
    return resolveContainedObjectKey(
      'ingredients',
      `${type}/${id}`,
      createBadRequest,
    );
  }

  async copyFile(sourceKey: string, destinationKey: string): Promise<void> {
    const safeSourceKey = assertSafeObjectKey(sourceKey, createBadRequest);
    const safeDestinationKey = assertSafeObjectKey(
      destinationKey,
      createBadRequest,
    );
    try {
      const command = new CopyObjectCommand({
        Bucket: this.bucket,
        CopySource: `${this.bucket}/${safeSourceKey}`,
        Key: safeDestinationKey,
      });

      await this.s3Client.send(command);
      this.logger.log(
        `File copied successfully from ${safeSourceKey} to ${safeDestinationKey}`,
      );
    } catch (error: unknown) {
      const s3Err = error as S3Error;
      const errorMessage = getErrorMessage(error) || 'Unknown error';
      const errorDetails = {
        code: s3Err?.name || s3Err?.code,
        destinationKey,
        message: errorMessage,
        sourceKey,
        statusCode: s3Err?.$metadata?.httpStatusCode || s3Err?.statusCode,
        ...(s3Err?.stack && { stack: s3Err.stack }),
      };
      this.logger.error(
        `Failed to copy file in S3: ${errorMessage}`,
        errorDetails,
      );
      throw error;
    }
  }

  async getFileStream(key: string): Promise<Readable> {
    const safeKey = assertSafeObjectKey(key, createBadRequest);
    try {
      const command = new GetObjectCommand({
        Bucket: this.bucket,
        Key: safeKey,
      });

      const response = await this.s3Client.send(command);
      return response.Body as Readable;
    } catch (error: unknown) {
      this.logger.error(
        `Failed to get file stream from S3: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  getPublicUrl(key: string): string {
    const safeKey = assertSafeObjectKey(key, createBadRequest);
    return `${this.configService.get('GENFEEDAI_CDN_URL')}/${safeKey}`;
  }
}
