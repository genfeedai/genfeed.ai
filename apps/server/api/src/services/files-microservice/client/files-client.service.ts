import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Readable } from 'node:stream';
import {
  type SplitUploadedFrame,
  splitUploadedFramesResponseSchema,
  uploadMetadataSchema,
} from '@api/services/files-microservice/client/files-client-split.schema';
import {
  FILES_REQUEST_TIMEOUT_MS,
  FilesRetryPolicy,
  sendFilesRequest,
} from '@api/services/files-microservice/client/files-request-retry.util';
import { isSelfHostedDeployment } from '@genfeedai/config';
import { FileInputType } from '@genfeedai/contracts';
import {
  type ImageProcessMetadata,
  type ImageProcessRequest,
  imageProcessResponseSchema,
  type MediaPerceptionArtefacts,
  type MediaPerceptionArtefactsRequest,
  type MediaPerceptionFingerprint,
  type MediaProbe,
  type MediaReadinessKind,
  mediaPerceptionArtefactsSchema,
  mediaPerceptionFingerprintSchema,
} from '@genfeedai/contracts/api-types/contracts';
import type {
  IApiUploadSource,
  ICoverStyle,
  IFFprobeResult,
  IFFprobeStream,
  IFileMetadata,
  IVideoDimensions,
  IWatermarkExportRequest,
  IWatermarkExportResult,
  UploadSource,
} from '@genfeedai/contracts/interfaces';
import { filesServiceAuthHeaders } from '@libs/auth/files-service-key';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import type { AxiosResponse } from 'axios';
import FormData from 'form-data';
import type { Observable } from 'rxjs';

const MULTIPART_MAX_BYTES = Number.POSITIVE_INFINITY;

/** One decode and a handful of encodes of an image the API already holds. */
const IMAGE_PROCESS_TIMEOUT_MS = 60 * 1000;

/** An image after the files service opened it and ran the requested outputs. */
export interface ProcessedImage {
  decoder: string;
  metadata: ImageProcessMetadata;
  outputs: Array<{
    channels: number;
    data: Buffer;
    format: string;
    height: number;
    width: number;
  }>;
}

/**
 * Perception downloads and hashes the whole asset, and extraction adds a seek,
 * an OCR pass and an upload per frame plus an audio transcode — far past the
 * module's 30s default for any real video.
 */
const PERCEPTION_FINGERPRINT_TIMEOUT_MS = 2 * 60 * 1000;
const PERCEPTION_ARTEFACTS_TIMEOUT_MS = 10 * 60 * 1000;

/** A Buffer can be replayed; anything else is a one-shot stream. */
function isStreamBody(data: Readable | Buffer): boolean {
  return !Buffer.isBuffer(data);
}

function filenameForUpload(contentType: string, filename = 'upload'): string {
  if (path.extname(filename)) {
    return filename;
  }

  const mime = contentType.split(';')[0]?.trim().toLowerCase();
  switch (mime) {
    case 'application/zip':
      return `${filename}.zip`;
    case 'audio/mpeg':
      return `${filename}.mp3`;
    case 'image/gif':
      return `${filename}.gif`;
    case 'image/jpeg':
      return `${filename}.jpg`;
    case 'image/png':
      return `${filename}.png`;
    case 'image/webp':
      return `${filename}.webp`;
    case 'video/mp4':
    case 'video/quicktime':
    case 'video/webm':
      return `${filename}.mp4`;
    default:
      return filename;
  }
}

@Traced()
@Injectable()
export class FilesClientService {
  private readonly filesServiceUrl: string;

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
  ) {
    this.filesServiceUrl =
      this.configService.get('GENFEEDAI_MICROSERVICES_FILES_URL') ||
      'http://localhost:3012';
  }

  /** The internal service key every files-service route requires. */
  private authHeaders(): Record<string, string> {
    return filesServiceAuthHeaders((key) => this.configService.get(key));
  }

  /** Options for a files-service request: the service key and a timeout. */
  private requestConfig(timeout: number): {
    headers: Record<string, string>;
    timeout: number;
  } {
    return { headers: this.authHeaders(), timeout };
  }

  /**
   * Every files-service call goes through here so retries follow one policy:
   * pre-send failures retry for any replayable call, mid-flight failures only
   * for calls that name `FilesRetryPolicy.IDEMPOTENT`.
   */
  private send<T>(
    operation: string,
    execute: () => Observable<AxiosResponse<T>>,
    options: {
      hasStreamBody?: boolean;
      retryPolicy?: FilesRetryPolicy;
    } = {},
  ): Promise<AxiosResponse<T>> {
    return sendFilesRequest(execute, {
      ...options,
      logger: this.loggerService,
      operation,
    });
  }

  async watermarkExport(
    payload: IWatermarkExportRequest,
  ): Promise<IWatermarkExportResult> {
    const response = await this.send('watermarkExport', () =>
      this.httpService.post<IWatermarkExportResult>(
        `${this.filesServiceUrl}/v1/files/watermark-export`,
        payload,
        this.requestConfig(600000),
      ),
    );
    return response.data;
  }

  async resizeImage(imageData: Buffer, target: IVideoDimensions) {
    try {
      const response = await this.send('resizeImage', () =>
        this.httpService.post(
          `${this.filesServiceUrl}/v1/files/processing/resize-image`,
          {
            height: target.height,
            imageData: imageData.toString('base64'),
            width: target.width,
          },
          this.requestConfig(FILES_REQUEST_TIMEOUT_MS.PROCESSING),
        ),
      );
      return Buffer.from(response.data.data, 'base64');
    } catch (error: unknown) {
      this.loggerService.error('Failed to resize image', error);
      throw error;
    }
  }

  async resizeImageFromUrl(imageUrl: string, target: IVideoDimensions) {
    try {
      const response = await this.send('resizeImageFromUrl', () =>
        this.httpService.post(
          `${this.filesServiceUrl}/v1/files/processing/resize-image`,
          {
            height: target.height,
            imageUrl,
            width: target.width,
          },
          this.requestConfig(FILES_REQUEST_TIMEOUT_MS.PROCESSING),
        ),
      );
      return Buffer.from(response.data.data, 'base64');
    } catch (error: unknown) {
      this.loggerService.error('Failed to resize image from URL', error);
      throw error;
    }
  }

  /**
   * Extract metadata from a file URL without uploading to S3
   * This is useful for refreshing metadata for existing files
   */
  async extractMetadataFromUrl(url: string): Promise<{
    width?: number;
    height?: number;
    duration?: number;
    size?: number;
    hasAudio?: boolean;
  }> {
    try {
      const response = await this.send(
        'extractMetadataFromUrl',
        () =>
          this.httpService.post(
            `${this.filesServiceUrl}/v1/files/metadata`,
            { url },
            this.requestConfig(FILES_REQUEST_TIMEOUT_MS.STANDARD),
          ),
        { retryPolicy: FilesRetryPolicy.IDEMPOTENT },
      );

      const metadata = response.data;

      // Extract dimensions from video stream
      const videoStream = metadata.streams?.find(
        (s: IFFprobeStream) => s.codec_type === 'video',
      );
      const audioStream = metadata.streams?.find(
        (s: IFFprobeStream) => s.codec_type === 'audio',
      );

      return {
        duration: Number(metadata.format?.duration) || 0,
        hasAudio: !!audioStream,
        height: videoStream?.height || 0,
        size: metadata.format?.size || 0,
        width: videoStream?.width || 0,
      };
    } catch (error: unknown) {
      this.loggerService.error('Failed to extract metadata from URL', error);
      throw error;
    }
  }

  /**
   * Probe a media URL and normalise the ffprobe payload into the persisted
   * `MediaProbe` shape used by the pre-publish media readiness gate (#4878).
   *
   * `kind` comes from the asset record rather than the probe: ffprobe reports
   * a still image as a single video stream, so the payload alone cannot tell
   * an image from a one-frame video.
   */
  async probeMediaFromUrl(
    url: string,
    kind: MediaReadinessKind,
  ): Promise<MediaProbe> {
    const response = await this.send(
      'probeMediaFromUrl',
      () =>
        this.httpService.post<IFFprobeResult>(
          `${this.filesServiceUrl}/v1/files/metadata`,
          { url },
          this.requestConfig(FILES_REQUEST_TIMEOUT_MS.STANDARD),
        ),
      { retryPolicy: FilesRetryPolicy.IDEMPOTENT },
    );
    return this.toMediaProbe(response.data, kind);
  }

  /** SHA-256 and size of the bytes behind an asset URL (#4879). */
  async fingerprintMedia(url: string): Promise<MediaPerceptionFingerprint> {
    const response = await this.send(
      'fingerprintMedia',
      () =>
        this.httpService.post<unknown>(
          `${this.filesServiceUrl}/v1/files/perception/fingerprint`,
          { url },
          this.requestConfig(PERCEPTION_FINGERPRINT_TIMEOUT_MS),
        ),
      { retryPolicy: FilesRetryPolicy.IDEMPOTENT },
    );
    return mediaPerceptionFingerprintSchema.parse(response.data);
  }

  /**
   * Model-free perception artefacts (#4879): sampled frames, OCR text and the
   * extracted audio track. The response is validated before it is trusted.
   */
  async extractPerceptionArtefacts(
    request: MediaPerceptionArtefactsRequest,
  ): Promise<MediaPerceptionArtefacts> {
    const response = await this.send(
      'extractPerceptionArtefacts',
      () =>
        this.httpService.post<unknown>(
          `${this.filesServiceUrl}/v1/files/perception/artefacts`,
          request,
          this.requestConfig(PERCEPTION_ARTEFACTS_TIMEOUT_MS),
        ),
      { retryPolicy: FilesRetryPolicy.IDEMPOTENT },
    );
    return mediaPerceptionArtefactsSchema.parse(response.data);
  }

  /**
   * Opens and transforms an image in the files service, so this process never
   * decodes bytes it did not make. Outputs come back as buffers in the order
   * requested (fewer when `firstUnderBytes` stopped the ladder early). A file
   * the decoder cannot read answers 422, which the caller turns into its own
   * "not an image" outcome.
   */
  async processImage(
    input: Buffer,
    request: Omit<ImageProcessRequest, 'inputBase64'>,
  ): Promise<ProcessedImage> {
    const response = await this.send(
      'processImage',
      () =>
        this.httpService.post<unknown>(
          `${this.filesServiceUrl}/v1/files/images/process`,
          { ...request, inputBase64: input.toString('base64') },
          this.requestConfig(IMAGE_PROCESS_TIMEOUT_MS),
        ),
      { retryPolicy: FilesRetryPolicy.IDEMPOTENT },
    );
    const parsed = imageProcessResponseSchema.parse(response.data);
    return {
      decoder: parsed.decoder,
      metadata: parsed.metadata,
      outputs: parsed.outputs.map((output) => ({
        channels: output.channels,
        data: Buffer.from(output.dataBase64, 'base64'),
        format: output.format,
        height: output.height,
        width: output.width,
      })),
    };
  }

  private toMediaProbe(
    probe: IFFprobeResult,
    kind: MediaReadinessKind,
  ): MediaProbe {
    const streams = Array.isArray(probe.streams) ? probe.streams : [];
    const videoStream = streams.find((stream) => stream.codec_type === 'video');
    const audioStream = streams.find((stream) => stream.codec_type === 'audio');
    const durationSeconds = this.readPositiveNumber(probe.format?.duration);

    return {
      audioCodec: this.readCodecName(audioStream),
      container: this.readNonEmptyString(probe.format?.format_name),
      // Still images have no meaningful duration; ffprobe reports either
      // nothing or a synthetic single-frame duration for them.
      durationSeconds: kind === 'image' ? null : durationSeconds,
      frameRate: kind === 'image' ? null : this.readFrameRate(videoStream),
      height: this.readPositiveInteger(videoStream?.height),
      kind,
      probedAt: new Date().toISOString(),
      sizeBytes: this.readNonNegativeInteger(probe.format?.size),
      videoCodec: this.readCodecName(videoStream),
      width: this.readPositiveInteger(videoStream?.width),
    };
  }

  private readCodecName(stream: IFFprobeStream | undefined): string | null {
    return this.readNonEmptyString(stream?.codec_name)?.toLowerCase() ?? null;
  }

  private readNonEmptyString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0
      ? value.trim()
      : null;
  }

  /**
   * Coerce only what ffprobe actually emits: a JSON number, or the numeric
   * string it uses for `duration` and `size`. Everything else stays null.
   * `Number()` alone would turn `true` into 1 and `null` or `''` into 0, which
   * reads downstream as a measured dimension or a zero-byte file rather than
   * as missing metadata.
   */
  private readFiniteNumber(value: unknown): number | null {
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : null;
    }
    if (typeof value !== 'string' || value.trim().length === 0) {
      return null;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private readPositiveNumber(value: unknown): number | null {
    const parsed = this.readFiniteNumber(value);
    return parsed !== null && parsed > 0 ? parsed : null;
  }

  private readPositiveInteger(value: unknown): number | null {
    const parsed = this.readPositiveNumber(value);
    return parsed === null ? null : Math.round(parsed);
  }

  private readNonNegativeInteger(value: unknown): number | null {
    const parsed = this.readFiniteNumber(value);
    return parsed !== null && parsed >= 0 ? Math.round(parsed) : null;
  }

  /** ffprobe reports frame rate as a `numerator/denominator` string. */
  private readFrameRate(stream: IFFprobeStream | undefined): number | null {
    const raw =
      this.readNonEmptyString(stream?.r_frame_rate) ??
      this.readNonEmptyString(stream?.avg_frame_rate);
    if (!raw) {
      return null;
    }
    const [numerator, denominator] = raw.split('/');
    const parsedNumerator = Number(numerator);
    const parsedDenominator =
      denominator === undefined ? 1 : Number(denominator);
    if (
      !Number.isFinite(parsedNumerator) ||
      !Number.isFinite(parsedDenominator) ||
      parsedDenominator === 0 ||
      parsedNumerator <= 0
    ) {
      return null;
    }
    return parsedNumerator / parsedDenominator;
  }

  async generateThumbnail(
    videoUrl: string,
    ingredientId: string,
    timeInSeconds?: number,
    width?: number,
    title?: string,
    isCover?: boolean,
    coverStyle?: ICoverStyle,
  ) {
    try {
      const response = await this.send('generateThumbnail', () =>
        this.httpService.post(
          `${this.filesServiceUrl}/v1/files/processing/generate-thumbnail`,
          {
            ingredientId,
            isCover,
            timeInSeconds,
            title,
            coverStyle,
            videoUrl,
            width,
          },
          this.requestConfig(FILES_REQUEST_TIMEOUT_MS.PROCESSING),
        ),
      );
      return response.data;
    } catch (error: unknown) {
      this.loggerService.error('Failed to generate thumbnail', error);
      throw error;
    }
  }

  /**
   * Overlay audio onto video using the files microservice.
   * Matches the POST /v1/files/processing/audio-overlay endpoint.
   */
  async assembleSpeech(params: {
    segments: { audioUrl: string; startSeconds: number; endSeconds: number }[];
    durationSeconds: number;
    outputKey?: string;
  }): Promise<{ publicUrl: string; s3Key: string; duration: number }> {
    const response = await this.send('assembleSpeech', () =>
      this.httpService.post(
        `${this.filesServiceUrl}/v1/files/processing/speech-assembly`,
        params,
        this.requestConfig(FILES_REQUEST_TIMEOUT_MS.HEAVY_PROCESSING),
      ),
    );
    return response.data;
  }

  async audioOverlay(params: {
    videoUrl: string;
    audioUrl: string;
    mixMode?: 'replace' | 'mix' | 'background';
    audioVolume?: number;
    videoVolume?: number;
    fadeIn?: number;
    fadeOut?: number;
    outputKey?: string;
  }): Promise<{
    publicUrl: string;
    s3Key: string;
    duration?: number;
  }> {
    try {
      const response = await this.send('audioOverlay', () =>
        this.httpService.post(
          `${this.filesServiceUrl}/v1/files/processing/audio-overlay`,
          params,
          this.requestConfig(FILES_REQUEST_TIMEOUT_MS.HEAVY_PROCESSING),
        ),
      );
      return response.data;
    } catch (error: unknown) {
      this.loggerService.error('Failed to overlay audio', error);
      throw error;
    }
  }

  /**
   * Run deterministic video QA (ffprobe + blackdetect/freezedetect/ebur128).
   * Matches POST /v1/files/processing/video-qa.
   */
  async inspectVideoQa(params: {
    videoUrl: string;
    isContactSheetEnabled: boolean;
    blackDurationSeconds: number;
    freezeDurationSeconds: number;
  }): Promise<{
    probeJson: string;
    detectLog: string;
    loudnessLog: string | null;
    decodeOk: boolean;
    contactSheetUrl: string | null;
  }> {
    try {
      const response = await this.send('inspectVideoQa', () =>
        this.httpService.post(
          `${this.filesServiceUrl}/v1/files/processing/video-qa`,
          params,
          this.requestConfig(FILES_REQUEST_TIMEOUT_MS.HEAVY_PROCESSING),
        ),
      );
      return response.data;
    } catch (error: unknown) {
      this.loggerService.error('Failed to inspect video QA', error);
      throw error;
    }
  }

  /**
   * PUT a stream or buffer at a presigned object URL.
   */
  async putStreamToUrl(
    uploadUrl: string,
    data: Readable | Buffer,
    contentType: string,
  ): Promise<void> {
    try {
      await this.send(
        'putStreamToUrl',
        () =>
          this.httpService.put(uploadUrl, data, {
            headers: { 'Content-Type': contentType },
            maxBodyLength: MULTIPART_MAX_BYTES,
            maxContentLength: MULTIPART_MAX_BYTES,
            timeout: FILES_REQUEST_TIMEOUT_MS.UPLOAD,
          }),
        { hasStreamBody: isStreamBody(data) },
      );
    } catch (error: unknown) {
      this.loggerService.error(
        'Failed to upload stream to presigned URL',
        error,
      );
      throw error;
    }
  }

  /**
   * Stream bytes to the files service without base64 JSON amplification.
   */
  async uploadStreamToS3(
    key: string,
    type: string,
    source: {
      contentType: string;
      filename?: string;
      data: Readable | Buffer;
    },
  ): Promise<IFileMetadata> {
    try {
      return await this.postMultipartUpload(
        key,
        type,
        source.data,
        source.contentType,
        source.filename,
      );
    } catch (error: unknown) {
      this.loggerService.error('Failed to upload file to S3', error);
      throw error;
    }
  }

  /**
   * Upload file to S3 via files app.
   * Buffer sources go over multipart, never JSON base64.
   */
  async uploadToS3(
    key: string,
    type: string,
    source: UploadSource,
  ): Promise<IFileMetadata> {
    try {
      if (source.type === FileInputType.BUFFER) {
        return await this.postMultipartUpload(
          key,
          type,
          source.data,
          source.contentType,
        );
      }

      const apiSource: IApiUploadSource = source;
      const uploadKey = this.allocateUploadKey(key, type);
      const response = await this.send('uploadToS3', () =>
        this.httpService.post(
          `${this.filesServiceUrl}/v1/files/upload`,
          { key: uploadKey, source: apiSource, type },
          this.requestConfig(FILES_REQUEST_TIMEOUT_MS.UPLOAD),
        ),
      );

      return this.validateUploadMetadata(response.data);
    } catch (error: unknown) {
      this.loggerService.error('Failed to upload file to S3', error);
      throw error;
    }
  }

  /**
   * Reprocess a canonical stored object without allocating another identity.
   * Only server code holding the database storage key calls this method; ordinary
   * upload entry points always allocate a fresh key when delivery is enabled.
   */
  async uploadToExistingObject(
    storageKey: string,
    type: string,
    source: UploadSource,
  ): Promise<IFileMetadata> {
    const prefix = `ingredients/${type}/`;
    if (!storageKey.startsWith(prefix) || storageKey === prefix) {
      throw new Error('Stored upload key does not match the media category');
    }
    const key = storageKey.slice(prefix.length);
    if (source.type === FileInputType.BUFFER) {
      return this.postMultipartUpload(
        key,
        type,
        source.data,
        source.contentType,
        undefined,
        true,
      );
    }
    const response = await this.send('uploadToExistingObject', () =>
      this.httpService.post(
        `${this.filesServiceUrl}/v1/files/upload`,
        { key, source, type },
        this.requestConfig(FILES_REQUEST_TIMEOUT_MS.UPLOAD),
      ),
    );
    return this.validateUploadMetadata(response.data);
  }

  private validateUploadMetadata(payload: unknown): IFileMetadata {
    const metadata = uploadMetadataSchema.parse(payload);
    if (
      this.configService.isAuthorizedMediaDeliveryEnabled &&
      !isSelfHostedDeployment() &&
      !metadata.s3Key
    ) {
      throw new Error('Uploaded media has no canonical stored key');
    }
    return metadata;
  }

  private allocateUploadKey(key: string, type: string): string {
    if (
      this.configService.isAuthorizedMediaDeliveryEnabled &&
      !isSelfHostedDeployment() &&
      [
        'images',
        'videos',
        'musics',
        'gifs',
        'audio',
        'audios',
        'voices',
      ].includes(type)
    ) {
      return `${randomUUID()}${path.extname(key)}`;
    }
    return key;
  }

  /** Delete one full storage key through the configured storage provider. */
  async deleteStoredObject(storageKey: string): Promise<void> {
    try {
      await this.send(
        'deleteStoredObject',
        () =>
          this.httpService.post(
            `${this.filesServiceUrl}/v1/files/delete`,
            { storageKey },
            this.requestConfig(FILES_REQUEST_TIMEOUT_MS.QUICK),
          ),
        { retryPolicy: FilesRetryPolicy.IDEMPOTENT },
      );
    } catch (error: unknown) {
      this.loggerService.error('Failed to delete stored object', {
        error: (error as Error)?.message || 'Unknown error',
        storageKey,
      });
      throw error;
    }
  }

  /** Whether one full storage key names an object, without reading it. */
  async storedObjectExists(storageKey: string): Promise<boolean> {
    const response = await this.send(
      'storedObjectExists',
      () =>
        this.httpService.post(
          `${this.filesServiceUrl}/v1/files/exists`,
          { storageKey },
          this.requestConfig(FILES_REQUEST_TIMEOUT_MS.QUICK),
        ),
      { retryPolicy: FilesRetryPolicy.IDEMPOTENT },
    );
    return response.data?.exists === true;
  }

  private async postMultipartUpload(
    key: string,
    type: string,
    file: Readable | Buffer,
    contentType: string,
    filename = 'upload',
    isExistingObject = false,
  ): Promise<IFileMetadata> {
    const uploadKey = isExistingObject
      ? key
      : this.allocateUploadKey(key, type);

    // A form is a one-shot stream, so each attempt builds its own.
    const response = await this.send(
      'postMultipartUpload',
      () => {
        const form = new FormData();
        form.append('contentType', contentType);
        form.append('file', file, {
          contentType,
          filename: filenameForUpload(contentType, filename),
        });
        form.append('key', uploadKey);
        form.append('type', type);

        return this.httpService.post(
          `${this.filesServiceUrl}/v1/files/upload/multipart`,
          form,
          {
            headers: { ...form.getHeaders(), ...this.authHeaders() },
            maxBodyLength: MULTIPART_MAX_BYTES,
            maxContentLength: MULTIPART_MAX_BYTES,
            timeout: FILES_REQUEST_TIMEOUT_MS.UPLOAD,
          },
        );
      },
      { hasStreamBody: isStreamBody(file) },
    );

    return this.validateUploadMetadata(response.data);
  }

  /**
   * Download file from S3 via files app
   */
  async getFileFromS3(
    key: string,
    type: string,
  ): Promise<NodeJS.ReadableStream> {
    try {
      const response = await this.send(
        'getFileFromS3',
        () =>
          this.httpService.get(
            `${this.filesServiceUrl}/v1/files/download/${type}/${key}`,
            {
              headers: this.authHeaders(),
              responseType: 'stream',
              timeout: FILES_REQUEST_TIMEOUT_MS.DOWNLOAD,
            },
          ),
        { retryPolicy: FilesRetryPolicy.IDEMPOTENT },
      );

      return response.data as NodeJS.ReadableStream;
    } catch (error: unknown) {
      this.loggerService.error('Failed to download file from S3', {
        error: (error as Error)?.message || 'Unknown error',
        key,
        statusCode: (error as { status?: number })?.status,
        type,
      });
      throw error;
    }
  }

  /**
   * Get presigned upload URL via files app
   */
  async getPresignedUploadUrl(
    key: string,
    type: string,
    contentType: string = 'application/octet-stream',
    _expiresIn: number = 3600,
    contentLength?: number,
  ): Promise<{
    uploadMethod?: 'POST_JSON' | 'PUT';
    uploadUrl: string;
    publicUrl: string;
    s3Key: string;
  }> {
    // In self-hosted mode (LOCAL + HYBRID), skip S3 presigned URL.
    // Return direct upload URL to the Files service, which uses LocalStorageProvider.
    if (isSelfHostedDeployment()) {
      const localKey = `ingredients/${type}/${key}`;
      return {
        publicUrl: `/local/${localKey}`,
        s3Key: localKey,
        uploadMethod: 'POST_JSON',
        uploadUrl: `${this.filesServiceUrl}/v1/files/upload`,
      };
    }

    try {
      const filename = this.allocateUploadKey(key, type);
      const response = await this.send(
        'getPresignedUploadUrl',
        () =>
          this.httpService.post(
            `${this.filesServiceUrl}/v1/files/presigned-upload`,
            {
              ...(contentLength !== undefined ? { contentLength } : {}),
              contentType,
              filename,
              type,
            },
            this.requestConfig(FILES_REQUEST_TIMEOUT_MS.QUICK),
          ),
        { retryPolicy: FilesRetryPolicy.IDEMPOTENT },
      );

      return {
        publicUrl: this.configService.isAuthorizedMediaDeliveryEnabled
          ? ''
          : response.data.publicUrl,
        s3Key: response.data.key,
        uploadMethod: 'PUT',
        uploadUrl: response.data.uploadUrl,
      };
    } catch (error: unknown) {
      this.loggerService.error('Failed to get presigned upload URL', error);
      throw error;
    }
  }

  /**
   * Get presigned download URL via files app
   */
  async getPresignedDownloadUrl(
    key: string,
    type: string,
    _expiresIn: number = 3600,
  ): Promise<string> {
    try {
      const response = await this.send(
        'getPresignedDownloadUrl',
        () =>
          this.httpService.get(
            `${this.filesServiceUrl}/v1/files/presigned-download/${type}/${key}`,
            this.requestConfig(FILES_REQUEST_TIMEOUT_MS.QUICK),
          ),
        { retryPolicy: FilesRetryPolicy.IDEMPOTENT },
      );

      return response.data.downloadUrl;
    } catch (error: unknown) {
      this.loggerService.error('Failed to get presigned download URL', error);
      throw error;
    }
  }

  /** Sign the exact persisted object key without URL path reinterpretation. */
  async getPresignedDownloadUrlForObjectKey(
    storageKey: string,
  ): Promise<string> {
    const response = await this.send(
      'getPresignedDownloadUrlForObjectKey',
      () =>
        this.httpService.post(
          `${this.filesServiceUrl}/v1/files/presigned-download`,
          { storageKey },
          this.requestConfig(FILES_REQUEST_TIMEOUT_MS.QUICK),
        ),
      { retryPolicy: FilesRetryPolicy.IDEMPOTENT },
    );
    return response.data.downloadUrl;
  }

  /**
   * Copy file within S3 via files app
   */
  async copyInS3(
    sourceKey: string,
    destinationKey: string,
    sourceType?: string,
    destinationType?: string,
  ): Promise<string | undefined> {
    try {
      const response = await this.send('copyInS3', () =>
        this.httpService.post<{ publicUrl?: unknown }>(
          `${this.filesServiceUrl}/v1/files/copy`,
          { destinationKey, destinationType, sourceKey, sourceType },
          this.requestConfig(FILES_REQUEST_TIMEOUT_MS.PROCESSING),
        ),
      );
      const publicUrl = response?.data?.publicUrl;
      return typeof publicUrl === 'string' && publicUrl.length > 0
        ? publicUrl
        : undefined;
    } catch (error: unknown) {
      const parsedError = error as Error & {
        code?: string;
        response?: { status?: number };
        statusCode?: number;
      };
      const errorMessage = parsedError?.message || 'Unknown error';
      const errorDetails = {
        code: parsedError?.code,
        destinationKey,
        message: errorMessage,
        sourceKey,
        statusCode: parsedError?.response?.status || parsedError?.statusCode,
        ...(parsedError?.stack && { stack: parsedError.stack }),
      };
      this.loggerService.error('Failed to copy file in S3', errorDetails);
      throw error;
    }
  }

  /**
   * Split a contact sheet image into individual frames
   */
  async splitImage(
    imageUrl: string,
    gridRows: number,
    gridCols: number,
    borderInset?: number,
  ): Promise<{ frames: Buffer[] }> {
    try {
      const response = await this.send('splitImage', () =>
        this.httpService.post(
          `${this.filesServiceUrl}/v1/files/processing/split-image`,
          {
            borderInset: borderInset ?? 10,
            gridCols,
            gridRows,
            imageUrl,
          },
          this.requestConfig(FILES_REQUEST_TIMEOUT_MS.PROCESSING),
        ),
      );

      // Decode base64 frames back to buffers
      const frames = response.data.frames.map((base64: string) =>
        Buffer.from(base64, 'base64'),
      );

      return { frames };
    } catch (error: unknown) {
      this.loggerService.error('Failed to split image', error);
      throw error;
    }
  }

  async splitImageAndUpload(
    imageUrl: string,
    gridRows: number,
    gridCols: number,
    borderInset?: number,
    options: { uploadKeys?: string[]; uploadType?: string } = {},
  ): Promise<{ frames: SplitUploadedFrame[] }> {
    const uploadType = options.uploadType ?? 'images';
    const uploadKeys =
      options.uploadKeys ??
      Array.from({ length: gridRows * gridCols }, (_, index) =>
        this.allocateUploadKey(
          `split-${randomUUID()}-${index}.jpg`,
          uploadType,
        ),
      );
    try {
      const response = await this.send('splitImageAndUpload', () =>
        this.httpService.post(
          `${this.filesServiceUrl}/v1/files/processing/split-image`,
          {
            borderInset: borderInset ?? 10,
            gridCols,
            gridRows,
            imageUrl,
            uploadKeys,
            uploadToS3: true,
            uploadType,
          },
          this.requestConfig(FILES_REQUEST_TIMEOUT_MS.PROCESSING),
        ),
      );
      return splitUploadedFramesResponseSchema.parse(response.data);
    } catch (error: unknown) {
      this.loggerService.error('Failed to split and upload image', error);
      throw error;
    }
  }
}
