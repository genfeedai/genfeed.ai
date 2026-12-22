import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { ConfigService } from '@files/config/config.service';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { FileRuntimeSettingsService } from '@files/services/runtime-settings/file-runtime-settings.service';
import { generateAndUploadImageThumbnail } from '@files/services/thumbnails/image-thumbnail.util';
import { readSvgBytes } from '@files/services/upload/svg-input.util';
import { isSelfHostedDeployment } from '@genfeedai/config';
import {
  UNATTRIBUTED_FORWARDED_HEADER,
  UNATTRIBUTED_FORWARDED_VALUE,
} from '@genfeedai/contracts/constants';
import type { StorageProvider } from '@genfeedai/storage';
import { LoggerService } from '@libs/logger/logger.service';
import { safeSharp } from '@libs/media/safe-sharp.util';
import {
  assertSafeObjectKey,
  resolveContainedObjectKey,
  resolveContainedPath,
} from '@libs/security';
import {
  type DestinationGuardOptions,
  safeFetch,
} from '@libs/security/destination-guard';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { createBadRequest } from '@libs/utils/error/create-bad-request.util';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';

const BASE64_DATA_URL_PREFIX_PATTERN = /^data:[^;]+;base64,/;

type UploadSource =
  | { type: 'file'; path: string; discardAfterUpload?: boolean }
  | { type: 'url'; url: string }
  | { type: 'base64'; data: string; contentType: string }
  | { type: 'buffer'; data: Buffer; contentType: string };

type FileUploadSource = Extract<UploadSource, { type: 'file' }>;
type UrlUploadSource = Extract<UploadSource, { type: 'url' }>;

type PreparedUpload = {
  body?: Buffer;
  filePath?: string;
  spooledPath?: string;
  size?: number;
  contentType: string;
  width?: number;
  height?: number;
  duration?: number;
  hasAudio: boolean;
  audioCodec?: string;
  container?: string;
};

type AudioProbe = {
  audioCodec: string;
  container?: string;
  duration: number;
};

type ProcessedUpload = PreparedUpload & {
  imageProcessingDuration: number;
};

/** Upload types stored at the CDN root (`banners/<id>`), not under `ingredients/`. */
export const CDN_ROOT_UPLOAD_TYPES = new Set([
  'banners',
  'logos',
  'references',
]);
const REMOTE_DOWNLOAD_MAX_BYTES = 200 * 1024 * 1024;
const REMOTE_DOWNLOAD_IDLE_TIMEOUT_MS = 60_000;
const SVG_CONTENT_TYPE = 'image/svg+xml';
const GLB_CONTENT_TYPE = 'model/gltf-binary';
// Rasterize SVG at up to 4x its nominal 72 dpi size so a small logo stays
// crisp, but never past a longest side of 2048px so a huge viewBox cannot
// produce an enormous PNG (or trip the pixel limit).
const SVG_BASE_DENSITY = 72;
const SVG_MAX_DENSITY = 288;
const SVG_RASTER_MAX_SIDE = 2048;

const createPayloadTooLarge = () =>
  new HttpException(
    'File size exceeds 200MB limit',
    HttpStatus.PAYLOAD_TOO_LARGE,
  );

@Injectable()
export class UploadService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly runtimeSettings: FileRuntimeSettingsService,
    private readonly configService: ConfigService,
    @Inject(FFmpegService) private readonly ffmpegService: FFmpegService,
    private readonly loggerService: LoggerService,
    @Inject('STORAGE_PROVIDER') private readonly storage: StorageProvider,
  ) {}

  async deleteStoredObject(storageKey: string): Promise<void> {
    const safeStorageKey = assertSafeObjectKey(storageKey, createBadRequest);
    await this.storage.delete(safeStorageKey);
  }

  /**
   * Stores one file under a public `assets/` key and returns its public URL.
   * For content that is not tenant data (a copy of a public social video),
   * which a visitor's browser must be able to play without a signed grant.
   */
  async uploadPublicFile(
    folder: string,
    key: string,
    filePath: string,
    contentType: string,
  ): Promise<{ publicUrl: string; s3Key: string; size: number }> {
    const storagePath = resolveContainedObjectKey(
      `assets/${folder}`,
      key,
      createBadRequest,
    );
    const containedFilePath = resolveContainedPath(
      FILES_TMP_ROOT,
      filePath,
      createBadRequest,
    );
    const storedPath = await this.storage.uploadFromFile(
      storagePath,
      containedFilePath,
      FILES_TMP_ROOT,
      contentType,
    );
    const { size } = await fs.promises.stat(containedFilePath);
    return {
      publicUrl: this.storage.getUrl(storedPath),
      s3Key: storedPath,
      size,
    };
  }

  /** Whether one full storage key names an object in the configured provider. */
  async storedObjectExists(storageKey: string): Promise<boolean> {
    const safeStorageKey = assertSafeObjectKey(storageKey, createBadRequest);
    return this.storage.exists(safeStorageKey);
  }

  private async getVideoDimensions(filePath: string): Promise<{
    width: number;
    height: number;
    duration: number;
    hasAudio: boolean;
  }> {
    const metadata = await this.ffmpegService.getVideoMetadata(filePath);
    const videoStream = metadata.streams?.find((s) => s.codec_type === 'video');
    const audioStream = metadata.streams?.find((s) => s.codec_type === 'audio');
    return {
      duration: Number(metadata.format?.duration) || 0,
      hasAudio: !!audioStream,
      height: videoStream?.height || 0,
      width: videoStream?.width || 0,
    };
  }

  /**
   * Run a probe against a buffer by writing it to a temp file.
   * Handles temp file creation and cleanup automatically
   */
  private async probeBufferViaTempFile<T>(
    buffer: Buffer,
    extension: string,
    probe: (tmpPath: string) => Promise<T>,
  ): Promise<T> {
    const tmpPath = resolveContainedPath(
      FILES_TMP_ROOT,
      `${randomUUID()}${extension}`,
      createBadRequest,
    );
    const tmpDir = path.dirname(tmpPath);
    await fs.promises.mkdir(tmpDir, { recursive: true });
    try {
      await fs.promises.writeFile(
        /* lgtm[js/path-injection] contained via resolveContainedPath */
        tmpPath,
        buffer,
      );
      return await probe(tmpPath);
    } finally {
      // Ensure cleanup even if errors occur
      await fs.promises
        .unlink(
          /* lgtm[js/path-injection] contained via resolveContainedPath */
          tmpPath,
        )
        .catch(() => undefined);
    }
  }

  /**
   * ffprobe an audio file. A file with no audio stream (corrupt, or another
   * media type declared as audio) is rejected rather than stored as audio.
   */
  private async probeAudio(filePath: string): Promise<AudioProbe> {
    const metadata = await this.ffmpegService.getVideoMetadata(filePath);
    const audioStream = metadata.streams?.find((s) => s.codec_type === 'audio');
    if (!audioStream) {
      throw new BadRequestException('Uploaded file has no readable audio');
    }
    return {
      audioCodec:
        String(audioStream.codec_name ?? '').toLowerCase() || 'unknown',
      container: metadata.format?.format_name || undefined,
      // MediaRecorder webm often has no container duration; fall back to the
      // stream's, then 0. Readable audio is accepted without a duration.
      duration:
        Number(metadata.format?.duration) || Number(audioStream.duration) || 0,
    };
  }

  private async getImageDimensions(
    input: Buffer | string,
  ): Promise<{ width: number; height: number }> {
    // Auto-rotate to get correct dimensions based on EXIF orientation
    const metadata = await safeSharp(input).rotate().metadata();
    return { height: metadata.height || 0, width: metadata.width || 0 };
  }

  private async prepareFileUpload(
    source: FileUploadSource,
    knownContentType?: string,
  ): Promise<PreparedUpload> {
    const filePath = resolveContainedPath(
      FILES_TMP_ROOT,
      source.path,
      createBadRequest,
    );
    const { size } = await fs.promises.stat(filePath);
    // A transport-provided type (e.g. the HTTP Content-Type of a remote
    // download) wins over the extension sniff, which cannot classify
    // extension-less URLs and only knows a narrow extension list.
    const contentType =
      this.normalizeContentType(knownContentType) ??
      this.resolveContentType(undefined, filePath);
    let width: number | undefined;
    let height: number | undefined;
    let duration: number | undefined;
    let hasAudio = false;
    let audioCodec: string | undefined;
    let container: string | undefined;

    if (contentType.startsWith('video/')) {
      const metadata = await this.getVideoDimensions(filePath);
      ({ width, height, duration, hasAudio } = metadata);
    } else if (
      contentType.startsWith('image/') &&
      contentType.includes('gif')
    ) {
      ({ width, height } = await this.getImageDimensions(filePath));
    } else if (contentType.startsWith('audio/')) {
      ({ audioCodec, container, duration } = await this.probeAudio(filePath));
      hasAudio = true;
    }

    return {
      audioCodec,
      container,
      contentType,
      duration,
      filePath,
      hasAudio,
      height,
      size,
      width,
    };
  }

  private parseRemoteUrl(remoteUrl: string): URL {
    if (!remoteUrl || typeof remoteUrl !== 'string') {
      throw new HttpException(
        'URL is required and must be a string',
        HttpStatus.BAD_REQUEST,
      );
    }
    try {
      return new URL(remoteUrl);
    } catch (error: unknown) {
      throw new HttpException(
        `Invalid URL: ${remoteUrl}`,
        HttpStatus.BAD_REQUEST,
        { cause: (error as Error)?.message || 'Invalid URL' },
      );
    }
  }

  /**
   * Only this deployment's own media origins may resolve inside the private
   * network: the CDN, and on self-hosted the files service that serves local
   * storage. Cloud never trusts the files service origin, whose unauthenticated
   * download routes would hand out any tenant's object.
   */
  private remoteDownloadPolicy(remoteUrl: URL): DestinationGuardOptions {
    const configuredUrls = [
      this.configService.get('GENFEEDAI_CDN_URL'),
      isSelfHostedDeployment()
        ? this.configService.get('GENFEEDAI_MICROSERVICES_FILES_URL')
        : undefined,
    ];
    const trustedOrigins = configuredUrls.flatMap((value) => {
      if (typeof value !== 'string' || !value) return [];
      try {
        return [new URL(value).origin];
      } catch {
        return [];
      }
    });
    return trustedOrigins.includes(remoteUrl.origin)
      ? { allowedOrigins: [remoteUrl.origin], allowPrivateNetwork: true }
      : {};
  }

  private async spoolRemoteUpload(
    remoteUrl: URL,
    key: string,
    url: string,
  ): Promise<{ contentType: string; tmpPath: string }> {
    this.loggerService.log(`${url} downloading remote file`, {
      key,
      url: remoteUrl.href,
    });

    const abort = new AbortController();
    const idleTimer = setTimeout(
      () => abort.abort(new Error('Remote download timed out')),
      REMOTE_DOWNLOAD_IDLE_TIMEOUT_MS,
    );
    try {
      const downloadStartTime = Date.now();
      const response = await safeFetch(
        remoteUrl,
        {
          // The URL may point back at the API over loopback. Declare the end
          // client unknown so the API never grants admin power from this
          // server's address.
          headers: {
            [UNATTRIBUTED_FORWARDED_HEADER]: UNATTRIBUTED_FORWARDED_VALUE,
          },
          redirect: 'error',
          signal: abort.signal,
        },
        this.remoteDownloadPolicy(remoteUrl),
      );
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        // A source that is gone is an answer the caller acts on, not a 400
        // about the request or a files fault, so it keeps its 404.
        if (response.status === HttpStatus.NOT_FOUND) {
          throw new HttpException(
            'The source object was not found',
            HttpStatus.NOT_FOUND,
          );
        }
        throw new Error(`Request failed with status code ${response.status}`);
      }
      const body = Readable.fromWeb(
        response.body as NodeWebReadableStream<Uint8Array>,
      );
      if (
        Number(response.headers.get('content-length')) >
        REMOTE_DOWNLOAD_MAX_BYTES
      ) {
        body.destroy();
        throw createPayloadTooLarge();
      }
      const contentType = this.resolveContentType(
        response.headers.get('content-type') ?? undefined,
        remoteUrl.href,
      );
      const extension = this.getExtensionFromContentType(contentType);
      const tmpPath = resolveContainedPath(
        FILES_TMP_ROOT,
        path.join('downloads', `${randomUUID()}${extension}`),
        createBadRequest,
      );
      const tmpDir = path.dirname(tmpPath);
      await fs.promises.mkdir(tmpDir, { recursive: true });

      let sizeBytes = 0;
      const byteCap = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          idleTimer.refresh();
          sizeBytes += chunk.byteLength;
          callback(
            sizeBytes > REMOTE_DOWNLOAD_MAX_BYTES
              ? createPayloadTooLarge()
              : null,
            chunk,
          );
        },
      });
      try {
        await pipeline(
          body,
          byteCap,
          fs.createWriteStream(
            /* lgtm[js/path-injection] contained via resolveContainedPath */
            tmpPath,
          ),
          { signal: abort.signal },
        );
      } catch (error: unknown) {
        await fs.promises
          .unlink(
            /* lgtm[js/path-injection] contained via resolveContainedPath */
            tmpPath,
          )
          .catch(() => undefined);
        throw error;
      }

      this.loggerService.log(`${url} remote download completed`, {
        contentType,
        downloadDuration: `${Date.now() - downloadStartTime}ms`,
        key,
        path: tmpPath,
        url: remoteUrl.href,
      });

      return { contentType, tmpPath };
    } catch (error: unknown) {
      // Release the upstream socket on every failed exit, including setup
      // failures before the body was piped anywhere.
      abort.abort();
      this.logFailure(
        'Failed to download file directly from URL',
        error,
        error,
      );

      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        `Failed to download file from URL: ${(error as Error)?.message || 'Unknown error'}`,
        HttpStatus.BAD_REQUEST,
      );
    } finally {
      clearTimeout(idleTimer);
    }
  }

  private async prepareUrlUpload(
    source: UrlUploadSource,
    key: string,
    url: string,
  ): Promise<PreparedUpload> {
    const remoteUrl = this.parseRemoteUrl(source.url);
    const spooled = await this.spoolRemoteUpload(remoteUrl, key, url);
    try {
      const prepared = await this.prepareFileUpload(
        { path: spooled.tmpPath, type: 'file' },
        spooled.contentType,
      );
      return { ...prepared, spooledPath: spooled.tmpPath };
    } catch (error: unknown) {
      // uploadToS3's finally only sees spooledPath once preparation returned;
      // a corrupt download (sharp/ffprobe failure) would otherwise leak the
      // spooled file in FILES_TMP_ROOT/downloads forever.
      await fs.promises
        .unlink(
          /* lgtm[js/path-injection] contained via resolveContainedPath */
          spooled.tmpPath,
        )
        .catch(() => undefined);
      throw error;
    }
  }

  private async prepareBinaryUpload(
    body: Buffer,
    contentType: string,
  ): Promise<PreparedUpload> {
    let width: number | undefined;
    let height: number | undefined;
    let duration: number | undefined;
    let hasAudio = false;
    let audioCodec: string | undefined;
    let container: string | undefined;

    if (contentType.startsWith('video/')) {
      const metadata = await this.probeBufferViaTempFile(
        body,
        '.mp4',
        (tmpPath) => this.getVideoDimensions(tmpPath),
      );
      ({ width, height, duration, hasAudio } = metadata);
      contentType = 'video/mp4';
    } else if (
      contentType.startsWith('image/') &&
      contentType.includes('gif')
    ) {
      ({ width, height } = await this.getImageDimensions(body));
    } else if (contentType.startsWith('audio/')) {
      ({ audioCodec, container, duration } = await this.probeBufferViaTempFile(
        body,
        this.getAudioExtensionFromContentType(
          contentType.split(';')[0]?.trim().toLowerCase() ?? '',
        ),
        (tmpPath) => this.probeAudio(tmpPath),
      ));
      hasAudio = true;
    }

    return {
      audioCodec,
      body,
      container,
      contentType,
      duration,
      hasAudio,
      height,
      width,
    };
  }

  private async prepareUpload(
    source: UploadSource,
    key: string,
    url: string,
  ): Promise<PreparedUpload> {
    switch (source.type) {
      case 'file':
        return this.prepareFileUpload(source);
      case 'url':
        return this.prepareUrlUpload(source, key, url);
      case 'base64':
        return this.prepareBinaryUpload(
          Buffer.from(
            source.data.replace(BASE64_DATA_URL_PREFIX_PATTERN, ''),
            'base64',
          ),
          source.contentType,
        );
      case 'buffer':
        return this.prepareBinaryUpload(source.data, source.contentType);
      default:
        throw new Error('Invalid upload source type');
    }
  }

  private async processImage(
    prepared: PreparedUpload,
    key: string,
    url: string,
  ): Promise<ProcessedUpload> {
    // Gifs pass through untouched: re-encoding via sharp would flatten an
    // animated gif to its first frame.
    if (
      !prepared.contentType.startsWith('image/') ||
      prepared.contentType.includes('gif')
    ) {
      return { ...prepared, imageProcessingDuration: 0 };
    }

    const isSvg =
      prepared.contentType.split(';')[0]?.trim().toLowerCase() ===
      SVG_CONTENT_TYPE;
    const imageInput = isSvg
      ? await readSvgBytes(prepared)
      : (prepared.filePath ?? prepared.body);
    if (!imageInput) {
      throw new Error('Image upload is missing a file path or buffer');
    }

    const imageProcessingStart = Date.now();
    const originalSizeBytes = prepared.body?.length ?? prepared.size ?? 0;
    const quality = (await this.runtimeSettings.get()).imageCompressionQuality;
    const processor = isSvg
      ? safeSharp(imageInput, {
          density: await this.resolveSvgDensity(imageInput),
        }).resize({
          fit: 'inside',
          height: SVG_RASTER_MAX_SIDE,
          width: SVG_RASTER_MAX_SIDE,
          withoutEnlargement: true,
        })
      : safeSharp(imageInput).rotate();
    let body: Buffer;
    let contentType: string;
    let width = prepared.width;
    let height = prepared.height;

    if (isSvg) {
      // A vector has no JPEG-style background to flatten onto: keep the
      // transparency and store a PNG every consumer can render.
      const rendered = await processor
        .png({ compressionLevel: 6 })
        .toBuffer({ resolveWithObject: true });
      body = rendered.data;
      width = rendered.info.width;
      height = rendered.info.height;
      contentType = 'image/png';
    } else if (prepared.contentType.includes('png')) {
      const rendered = await processor
        .png({ compressionLevel: 6, quality })
        .toBuffer({ resolveWithObject: true });
      body = rendered.data;
      width = rendered.info.width;
      height = rendered.info.height;
      contentType = 'image/png';
    } else if (prepared.contentType.includes('webp')) {
      const rendered = await processor
        .webp({ quality })
        .toBuffer({ resolveWithObject: true });
      body = rendered.data;
      width = rendered.info.width;
      height = rendered.info.height;
      contentType = 'image/webp';
    } else {
      const rendered = await processor
        .jpeg({ quality })
        .toBuffer({ resolveWithObject: true });
      body = rendered.data;
      width = rendered.info.width;
      height = rendered.info.height;
      contentType = 'image/jpeg';
    }

    const imageProcessingDuration = Date.now() - imageProcessingStart;
    this.loggerService.log(`${url} image processing completed`, {
      compressionRatio: `${((1 - body.length / originalSizeBytes) * 100).toFixed(1)}%`,
      imageProcessingDuration: `${imageProcessingDuration}ms`,
      key,
      originalSize: `${(originalSizeBytes / (1024 * 1024)).toFixed(2)} MB`,
      processedSize: `${(body.length / (1024 * 1024)).toFixed(2)} MB`,
    });

    return {
      ...prepared,
      body,
      contentType,
      filePath: undefined,
      height,
      imageProcessingDuration,
      width,
    };
  }

  /**
   * The density to rasterize an SVG at: sharp reads the nominal size at 72 dpi,
   * so scale up for sharpness but down for a very large drawing.
   */
  private async resolveSvgDensity(input: Buffer | string): Promise<number> {
    const { height, width } = await safeSharp(input).metadata();
    const longestSide = Math.max(width ?? 0, height ?? 0);
    if (longestSide <= 0) {
      return SVG_MAX_DENSITY;
    }
    return Math.max(
      1,
      Math.min(
        SVG_MAX_DENSITY,
        (SVG_BASE_DENSITY * SVG_RASTER_MAX_SIDE) / longestSide,
      ),
    );
  }

  /** A source that is gone (404) is the caller's answer to act on, so it logs at warn. */
  private logFailure(message: string, error: unknown, context: unknown): void {
    const isMissingSource =
      error instanceof HttpException &&
      error.getStatus() === HttpStatus.NOT_FOUND;
    if (isMissingSource) this.loggerService.warn(message, context);
    else this.loggerService.error(message, context);
  }

  private uploadProcessedObject(
    prepared: PreparedUpload,
    processed: ProcessedUpload,
    storagePath: string,
  ) {
    const mainUploadPromise = processed.body
      ? this.storage.upload(processed.body, storagePath, processed.contentType)
      : processed.filePath
        ? this.storage.uploadFromFile(
            storagePath,
            processed.filePath,
            FILES_TMP_ROOT,
            processed.contentType,
          )
        : Promise.reject(new Error('Upload source produced no file or buffer'));
    return Promise.all([
      mainUploadPromise,
      generateAndUploadImageThumbnail({
        body: processed.body,
        height: processed.height,
        logger: this.loggerService,
        processedContentType: processed.contentType,
        sourceContentType: prepared.contentType,
        storage: this.storage,
        storagePath,
        width: processed.width,
      }),
    ]);
  }

  async uploadToS3(
    key: string,
    type: string,
    source: UploadSource,
  ): Promise<{
    audioCodec?: string;
    container?: string;
    contentType?: string;
    width?: number;
    height?: number;
    duration?: number;
    size?: number;
    hasAudio?: boolean;
    publicUrl: string;
    s3Key: string;
    thumbnailKey?: string;
    thumbnailUrl?: string;
  }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const uploadStartTime = Date.now();

    this.loggerService.log(`${url} starting upload`, {
      key,
      sourceType: source.type,
      type,
      ...(source.type === 'url' && { url: source.url }),
      ...(source.type === 'file' && { path: source.path }),
    });

    let prepared: PreparedUpload | undefined;
    try {
      const prepareStartTime = Date.now();
      prepared = await this.prepareUpload(source, key, url);
      const prepareDuration = Date.now() - prepareStartTime;
      const preparedSize = prepared.body?.length ?? prepared.size ?? 0;

      this.loggerService.log(`${url} file preparation completed`, {
        bufferSize: `${(preparedSize / (1024 * 1024)).toFixed(2)} MB`,
        bufferSizeBytes: preparedSize,
        contentType: prepared.contentType,
        key,
        prepareDuration: `${prepareDuration}ms`,
        sourceType: source.type,
        ...(prepared.width &&
          prepared.height && {
            dimensions: `${prepared.width}x${prepared.height}`,
          }),
        ...(prepared.duration && { duration: `${prepared.duration}s` }),
        hasAudio: prepared.hasAudio,
      });

      const processed = await this.processImage(prepared, key, url);
      const storagePath = CDN_ROOT_UPLOAD_TYPES.has(type)
        ? resolveContainedObjectKey(type, key, createBadRequest)
        : resolveContainedObjectKey(
            'ingredients',
            `${type}/${key}`,
            createBadRequest,
          );
      const processedSize = processed.body?.length ?? processed.size ?? 0;

      const s3UploadStartTime = Date.now();
      this.loggerService.log(`${url} starting storage upload`, {
        bufferSize: `${(processedSize / (1024 * 1024)).toFixed(2)} MB`,
        contentType: processed.contentType,
        key,
        storagePath,
      });

      const [storedPath, thumbnail] = await this.uploadProcessedObject(
        prepared,
        processed,
        storagePath,
      );
      const publicUrl = this.storage.getUrl(storedPath);

      // The caller cannot delete this file itself: it lives on this disk.
      if (
        source.type === 'file' &&
        source.discardAfterUpload &&
        prepared.filePath
      ) {
        await fs.promises
          .unlink(
            /* lgtm[js/path-injection] contained via resolveContainedPath */
            prepared.filePath,
          )
          .catch((error: unknown) => {
            this.loggerService.warn(`${url} could not delete source file`, {
              error,
              key,
            });
          });
      }

      const s3UploadDuration = Date.now() - s3UploadStartTime;
      const totalDuration = Date.now() - uploadStartTime;

      this.loggerService.log(`${url} upload completed successfully`, {
        bufferSize: `${(processedSize / (1024 * 1024)).toFixed(2)} MB`,
        contentType: processed.contentType,
        key,
        prepareDuration: `${prepareDuration}ms`,
        publicUrl,
        storagePath: storedPath,
        ...(processed.imageProcessingDuration > 0 && {
          imageProcessingDuration: `${processed.imageProcessingDuration}ms`,
        }),
        s3UploadDuration: `${s3UploadDuration}ms`,
        totalDuration: `${totalDuration}ms`,
        ...(processed.width &&
          processed.height && {
            dimensions: `${processed.width}x${processed.height}`,
          }),
        ...(processed.duration && { duration: `${processed.duration}s` }),
        hasAudio: processed.hasAudio,
      });

      return {
        ...(processed.audioCodec && { audioCodec: processed.audioCodec }),
        ...(processed.container && { container: processed.container }),
        ...(thumbnail && {
          thumbnailKey: thumbnail.thumbnailKey,
          thumbnailUrl: thumbnail.thumbnailUrl,
        }),
        contentType: processed.contentType,
        duration: processed.duration || 0,
        hasAudio: processed.hasAudio,
        height: processed.height || 0,
        publicUrl,
        s3Key: storedPath,
        size: processedSize,
        width: processed.width || 0,
      };
    } catch (error: unknown) {
      const totalDuration = Date.now() - uploadStartTime;
      const parsedError = error as {
        response?: { status?: number };
        stack?: string;
        message?: string;
      };
      this.logFailure(`${url} upload failed`, error, {
        duration: `${totalDuration}ms`,
        error: (error as Error)?.message,
        key,
        sourceType: source.type,
        type,
        ...(parsedError?.response && {
          statusCode: parsedError.response.status,
        }),
        ...(parsedError?.stack && { stack: parsedError.stack }),
      });

      throw error;
    } finally {
      if (prepared?.spooledPath) {
        await fs.promises
          .unlink(
            /* lgtm[js/path-injection] contained via resolveContainedPath */
            prepared.spooledPath,
          )
          .catch(() => undefined);
      }
    }
  }

  private getExtensionFromContentType(contentType: string): string {
    const mime = contentType.split(';')[0]?.trim().toLowerCase();
    switch (mime) {
      case 'application/pdf':
        return '.pdf';
      case 'application/zip':
        return '.zip';
      case 'image/gif':
        return '.gif';
      case 'image/jpeg':
        return '.jpg';
      case 'image/png':
        return '.png';
      case SVG_CONTENT_TYPE:
        return '.svg';
      case 'image/webp':
        return '.webp';
      case GLB_CONTENT_TYPE:
        return '.glb';
      case 'video/mp4':
      case 'video/quicktime':
      case 'video/webm':
        return '.mp4';
      default:
        return mime?.startsWith('audio/')
          ? this.getAudioExtensionFromContentType(mime)
          : '';
    }
  }

  /**
   * ffprobe sniffs the content, but the probe's path guard only accepts an
   * allowlisted extension, so audio gets one derived from the declared type.
   */
  private getAudioExtensionFromContentType(mime: string): string {
    switch (mime) {
      case 'audio/aac':
        return '.aac';
      case 'audio/flac':
      case 'audio/x-flac':
        return '.flac';
      case 'audio/mp4':
      case 'audio/x-m4a':
        return '.m4a';
      case 'audio/ogg':
      case 'audio/opus':
        return '.ogg';
      case 'audio/wav':
      case 'audio/wave':
      case 'audio/x-wav':
        return '.wav';
      case 'audio/webm':
        return '.webm';
      default:
        return '.mp3';
    }
  }

  /**
   * A usable media type from a transport header, or undefined when the header
   * is absent or carries no information (octet-stream), so callers can fall
   * back to the extension sniff.
   */
  private normalizeContentType(value?: string): string | undefined {
    const mime = value?.split(';')[0]?.trim().toLowerCase();
    if (!mime || mime === 'application/octet-stream') {
      return undefined;
    }
    return mime;
  }

  private resolveContentType(headerValue?: string, url?: string): string {
    const fromUrl = url ? this.getExtensionFromUrl(url) : '';
    // Model hosts serve GLB as octet-stream; the extension is the better signal.
    if (
      fromUrl === '.glb' &&
      (!headerValue ||
        headerValue.split(';')[0]?.trim().toLowerCase() ===
          'application/octet-stream')
    ) {
      return GLB_CONTENT_TYPE;
    }

    if (headerValue && typeof headerValue === 'string') {
      return headerValue;
    }

    if (!url) {
      return 'application/octet-stream';
    }

    const extension = this.getExtensionFromUrl(url);
    switch (extension) {
      case '.mp4':
      case '.mov':
      case '.webm':
      case '.mkv':
        return 'video/mp4';
      case '.jpg':
      case '.jpeg':
        return 'image/jpeg';
      case '.png':
        return 'image/png';
      case '.svg':
        return SVG_CONTENT_TYPE;
      case '.webp':
        return 'image/webp';
      case '.gif':
        return 'image/gif';
      case '.wav':
        return 'audio/wav';
      case '.mp3':
        return 'audio/mpeg';
      case '.m4a':
        return 'audio/mp4';
      case '.ogg':
        return 'audio/ogg';
      case '.pdf':
        return 'application/pdf';
      case '.zip':
        return 'application/zip';
      case '.glb':
        return GLB_CONTENT_TYPE;
      default:
        return 'application/octet-stream';
    }
  }

  private getExtensionFromUrl(url: string): string {
    try {
      const parsed = new URL(url);
      return path.extname(parsed.pathname).toLowerCase();
    } catch {
      return path.extname(url).toLowerCase();
    }
  }
}
