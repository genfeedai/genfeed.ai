import { randomBytes, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import { ConfigService } from '@files/config/config.service';
import { DEFAULT_DOWNLOAD_MAX_BYTES } from '@files/constants/download.constants';
import { downloadPublicMediaToFile } from '@files/services/audio-overlay/media-download';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import {
  REVALIDATING_CACHE_CONTROL,
  S3Service,
} from '@files/services/s3/s3.service';
import { overlayTitle } from '@files/services/thumbnails/thumbnail-title-overlay.util';
import { WatermarkExportService } from '@files/services/watermark-export/watermark-export.service';
import { isSelfHostedDeployment } from '@genfeedai/config';
import type { ICoverStyle } from '@genfeedai/contracts/interfaces';
import type { StorageProvider } from '@genfeedai/storage';
import { LoggerService } from '@libs/logger/logger.service';
import { safeSharp } from '@libs/media/safe-sharp.util';
import { assertSafeSegment, resolveContainedPath } from '@libs/security';
import {
  DestinationGuardError,
  safeFetch,
} from '@libs/security/destination-guard';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { createBadRequest } from '@libs/utils/error/create-bad-request.util';
import { Inject, Injectable, Optional } from '@nestjs/common';

const FAST_SEEK_PROBE_BYTES = 16;
const FAST_SEEK_PROBE_TIMEOUT_MS = 5_000;
const FAST_SEEK_RW_TIMEOUT_US = 10_000_000;
const FAST_SEEK_TIMEOUT_MS = 15_000;
const MAX_FAST_SEEK_PROXY_REQUESTS = 16;
const MAX_FAST_SEEK_PROXY_BYTES = 16 * 1024 * 1024;
const FORWARDED_RESPONSE_HEADERS = [
  'accept-ranges',
  'content-length',
  'content-range',
  'content-type',
  'etag',
  'last-modified',
] as const;

type FastSeekDemuxer = 'mov' | 'matroska';

const BLOCKED_PROXY_CONTENT_TYPES = new Set([
  'application/dash+xml',
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'application/xhtml+xml',
  'application/xml',
  'audio/mpegurl',
  'audio/x-mpegurl',
]);

function isRejectedProxyContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const normalized = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return (
    normalized.startsWith('text/') ||
    BLOCKED_PROXY_CONTENT_TYPES.has(normalized)
  );
}

/**
 * Maps known single-file binary video container headers to an explicit FFmpeg
 * input demuxer so FFmpeg can never auto-detect playlist demuxers (HLS, DASH,
 * concat) and follow embedded external URLs.
 */
function sniffSafeFastSeekDemuxer(headerBytes: Buffer): FastSeekDemuxer | null {
  if (
    headerBytes.length >= 8 &&
    headerBytes.subarray(4, 8).toString('ascii') === 'ftyp'
  ) {
    return 'mov';
  }
  if (
    headerBytes.length >= 4 &&
    headerBytes[0] === 0x1a &&
    headerBytes[1] === 0x45 &&
    headerBytes[2] === 0xdf &&
    headerBytes[3] === 0xa3
  ) {
    return 'matroska';
  }
  return null;
}

async function readProbeHeaderBytes(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Buffer> {
  if (!body) {
    return Buffer.alloc(0);
  }
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    while (totalBytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        const remaining = maxBytes - totalBytes;
        const slice =
          value.byteLength > remaining ? value.subarray(0, remaining) : value;
        chunks.push(Buffer.from(slice));
        totalBytes += slice.byteLength;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return Buffer.concat(chunks, totalBytes);
}

function copySafeProxyHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = headers.get(name);
    if (value) out[name] = value;
  }
  return out;
}

interface SafeRangeProxyHandle {
  close: () => Promise<void>;
  getSsrfError: () => DestinationGuardError | undefined;
  url: string;
}

/**
 * Ephemeral 127.0.0.1 range proxy bound for a single thumbnail extraction.
 * FFmpeg never receives the remote URL directly; every byte/range request
 * flows through `safeFetch` (public IPs, per-hop redirect validation, DNS pin).
 */
async function startSafeRangeProxy(
  targetUrl: string,
): Promise<SafeRangeProxyHandle> {
  const token = randomBytes(16).toString('hex');
  const expectedPath = `/${token}`;
  let requestCount = 0;
  let totalBytesSent = 0;
  let ssrfError: DestinationGuardError | undefined;
  const activeControllers = new Set<AbortController>();

  const handleRequest = async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    const method = req.method?.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    if (req.url !== expectedPath) {
      res.writeHead(404).end();
      return;
    }
    requestCount += 1;
    if (requestCount > MAX_FAST_SEEK_PROXY_REQUESTS) {
      res.writeHead(429).end();
      return;
    }

    const controller = new AbortController();
    activeControllers.add(controller);
    const onClose = () => controller.abort();
    req.once('close', onClose);

    try {
      const headers: Record<string, string> = {};
      if (typeof req.headers.range === 'string' && req.headers.range.trim()) {
        headers.Range = req.headers.range;
      }
      const timeoutSignal = AbortSignal.timeout(FAST_SEEK_TIMEOUT_MS);
      const signal = AbortSignal.any([controller.signal, timeoutSignal]);
      const upstream = await safeFetch(targetUrl, {
        headers,
        method,
        signal,
      });

      if (isRejectedProxyContentType(upstream.headers.get('content-type'))) {
        await upstream.body?.cancel();
        res.writeHead(415).end();
        return;
      }

      res.writeHead(upstream.status, copySafeProxyHeaders(upstream.headers));
      if (method === 'HEAD' || !upstream.body) {
        await upstream.body?.cancel();
        res.end();
        return;
      }

      const upstreamStream = Readable.fromWeb(
        upstream.body as NodeWebReadableStream<Uint8Array>,
      );
      const byteCap = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          totalBytesSent += chunk.byteLength;
          callback(
            totalBytesSent > MAX_FAST_SEEK_PROXY_BYTES
              ? new Error('Fast-seek proxy byte cap exceeded')
              : null,
            chunk,
          );
        },
      });
      await pipeline(upstreamStream, byteCap, res, { signal });
    } catch (error: unknown) {
      if (error instanceof DestinationGuardError) {
        ssrfError ??= error;
        if (!res.headersSent) res.writeHead(403);
        res.end();
        return;
      }
      if (!res.headersSent) {
        res.writeHead(502).end();
      } else {
        res.destroy();
      }
    } finally {
      req.removeListener('close', onClose);
      activeControllers.delete(controller);
    }
  };

  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const { port } = server.address() as AddressInfo;
  return {
    close: async () => {
      for (const controller of activeControllers) {
        controller.abort();
      }
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
    getSsrfError: () => ssrfError,
    url: `http://127.0.0.1:${port}${expectedPath}`,
  };
}

@Injectable()
export class VideoThumbnailService {
  private readonly constructorName = this.constructor.name;

  constructor(
    private readonly loggerService: LoggerService,
    private readonly ffmpegService: FFmpegService,
    private readonly s3Service: S3Service,
    private readonly watermarkExport: WatermarkExportService,
    @Inject('STORAGE_PROVIDER') private readonly storage: StorageProvider,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  /**
   * Generate thumbnail from video and upload to S3
   * @param videoUrl - URL or S3 key of the video
   * @param ingredientId - ID of the ingredient/video
   * @param timeInSeconds - Time in seconds to extract frame (default: 1)
   * @param width - Thumbnail width (default: 720, will maintain aspect ratio)
   * @param title - Optional title laid over the frame as a cover
   * @param coverStyle - The cover title style and the brand signature laid over the frame
   * @returns Public URL of the uploaded thumbnail
   */
  async generateThumbnail(
    videoUrl: string,
    ingredientId: string,
    timeInSeconds: number = 1,
    width: number = 720,
    title?: string,
    isCover = false,
    coverStyle?: ICoverStyle,
  ): Promise<string> {
    const safeIngredientId = assertSafeSegment(
      ingredientId,
      'ingredientId',
      createBadRequest,
    );
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const thumbnailStartTime = Date.now();

    this.loggerService.log(`${url} started`, {
      ingredientId,
      timeInSeconds,
      videoUrl,
      width,
    });

    try {
      const tempPath = this.ffmpegService.getTempPath(
        'thumbnail',
        safeIngredientId,
      );

      const videoPath = resolveContainedPath(
        tempPath,
        'input.mp4',
        createBadRequest,
      );
      const thumbnailPath = resolveContainedPath(
        tempPath,
        'thumbnail.jpg',
        createBadRequest,
      );

      // Ensure temp directory exists
      await fs.promises.mkdir(tempPath, { recursive: true });

      const isRemoteHttpUrl =
        videoUrl.startsWith('http://') || videoUrl.startsWith('https://');
      const { downloadDuration, extractDuration } =
        await this.extractVideoFrame({
          ingredientId,
          isRemoteHttpUrl,
          logPrefix: url,
          thumbnailPath,
          timeInSeconds,
          videoPath,
          videoUrl,
        });

      // Resize thumbnail using sharp (maintain aspect ratio)
      const resizeStartTime = Date.now();
      const resizedThumbnailBuffer = await this.composeThumbnail(
        thumbnailPath,
        width,
        title,
        coverStyle,
      );
      const resizeDuration = Date.now() - resizeStartTime;

      const thumbnailSizeKB = (resizedThumbnailBuffer.length / 1024).toFixed(2);

      this.loggerService.log(`${url} thumbnail resized`, {
        ingredientId,
        resizeDuration: `${resizeDuration}ms`,
        thumbnailSize: `${thumbnailSizeKB} KB`,
        width,
      });

      const { s3Key, publicUrl, uploadDuration } = await this.uploadThumbnail(
        resizedThumbnailBuffer,
        safeIngredientId,
        isCover || Boolean(title),
      );
      const totalDuration = Date.now() - thumbnailStartTime;

      await this.ffmpegService.cleanupTempFiles(videoPath, thumbnailPath);

      this.loggerService.log(`${url} succeeded`, {
        downloadDuration: `${downloadDuration}ms`,
        extractDuration: `${extractDuration}ms`,
        ingredientId,
        resizeDuration: `${resizeDuration}ms`,
        s3Key,
        thumbnailSize: `${thumbnailSizeKB} KB`,
        thumbnailUrl: publicUrl,
        totalDuration: `${totalDuration}ms`,
        uploadDuration: `${uploadDuration}ms`,
      });

      return publicUrl;
    } catch (error: unknown) {
      const totalDuration = Date.now() - thumbnailStartTime;
      this.loggerService.error(`${url} failed`, error, {
        duration: `${totalDuration}ms`,
        ingredientId,
        videoUrl,
      });
      throw error;
    }
  }

  /** Resizes the extracted frame, then lays the cover title and the brand signature over it. */
  private async composeThumbnail(
    framePath: string,
    width: number,
    title?: string,
    coverStyle?: ICoverStyle,
  ): Promise<Buffer> {
    if (!title && !coverStyle?.signature) {
      return safeSharp(framePath)
        .resize(width, null, { withoutEnlargement: true })
        .jpeg({ quality: 85 })
        .toBuffer();
    }
    const resizedFrame = await safeSharp(framePath)
      .resize(width, null, { withoutEnlargement: true })
      .toBuffer();
    const titled = title
      ? (await overlayTitle(resizedFrame, title, coverStyle?.title)).image
      : resizedFrame;
    const signed = coverStyle?.signature
      ? await this.watermarkExport.applyToImage(titled, [coverStyle.signature])
      : titled;
    return safeSharp(signed).jpeg({ quality: 85 }).toBuffer();
  }

  private async extractVideoFrame(input: {
    ingredientId: string;
    isRemoteHttpUrl: boolean;
    logPrefix: string;
    thumbnailPath: string;
    timeInSeconds: number;
    videoPath: string;
    videoUrl: string;
  }): Promise<{ downloadDuration: number; extractDuration: number }> {
    const {
      ingredientId,
      isRemoteHttpUrl,
      logPrefix,
      thumbnailPath,
      timeInSeconds,
      videoPath,
      videoUrl,
    } = input;

    // The remote fetches below refuse private addresses, and the files this
    // install serves itself are on one.
    const isLocalMedia = this.isLocalMediaUrl(videoUrl);
    if (isRemoteHttpUrl && !isLocalMedia) {
      const fastSeekStartTime = Date.now();
      const extractedRemotely = await this.tryFastSeekRemoteFrame(
        videoUrl,
        thumbnailPath,
        timeInSeconds,
        ingredientId,
      );
      if (extractedRemotely) {
        const extractDuration = Date.now() - fastSeekStartTime;
        this.loggerService.log(
          `${logPrefix} frame extracted via remote fast-seek`,
          {
            extractDuration: `${extractDuration}ms`,
            ingredientId,
            timeInSeconds,
          },
        );
        return { downloadDuration: 0, extractDuration };
      }
    }

    const downloadStartTime = Date.now();
    if (isLocalMedia) {
      await downloadPublicMediaToFile(
        videoUrl,
        videoPath,
        DEFAULT_DOWNLOAD_MAX_BYTES,
        this.configService,
      );
    } else if (isRemoteHttpUrl) {
      await this.s3Service.downloadFromUrl(videoUrl, videoPath);
    } else {
      await this.s3Service.downloadFile(videoUrl, videoPath);
    }
    const downloadDuration = Date.now() - downloadStartTime;

    const videoSizeMB = await fs.promises
      .stat(videoPath)
      .then((stats) => (stats.size / (1024 * 1024)).toFixed(2))
      .catch(() => 'unknown');

    this.loggerService.log(`${logPrefix} video downloaded`, {
      downloadDuration: `${downloadDuration}ms`,
      ingredientId,
      videoSize: `${videoSizeMB} MB`,
      videoUrl,
    });

    const extractStartTime = Date.now();
    await this.ffmpegService.extractFrame(
      videoPath,
      thumbnailPath,
      timeInSeconds,
    );
    const extractDuration = Date.now() - extractStartTime;

    this.loggerService.log(`${logPrefix} frame extracted`, {
      extractDuration: `${extractDuration}ms`,
      ingredientId,
      timeInSeconds,
    });

    return { downloadDuration, extractDuration };
  }

  /** A file of this self-hosted install, served from its own media base URL. */
  private isLocalMediaUrl(url: string): boolean {
    const mediaBaseUrl = this.configService?.get('GENFEEDAI_CDN_URL');
    return (
      isSelfHostedDeployment() &&
      Boolean(mediaBaseUrl) &&
      url.startsWith(`${mediaBaseUrl}/`)
    );
  }

  private async probeSafeFastSeekDemuxer(
    videoUrl: string,
    ingredientId: string,
  ): Promise<FastSeekDemuxer | null> {
    try {
      const probe = await safeFetch(videoUrl, {
        headers: { Range: `bytes=0-${FAST_SEEK_PROBE_BYTES - 1}` },
        signal: AbortSignal.timeout(FAST_SEEK_PROBE_TIMEOUT_MS),
      });
      const supportsRanges =
        probe.status === 206 ||
        probe.headers.get('accept-ranges')?.toLowerCase() === 'bytes';
      if (
        !probe.ok ||
        !supportsRanges ||
        isRejectedProxyContentType(probe.headers.get('content-type'))
      ) {
        await probe.body?.cancel();
        return null;
      }
      const headerBytes = await readProbeHeaderBytes(
        probe.body,
        FAST_SEEK_PROBE_BYTES,
      );
      return sniffSafeFastSeekDemuxer(headerBytes);
    } catch (error: unknown) {
      if (error instanceof DestinationGuardError) {
        throw error;
      }
      this.loggerService.warn(
        `${this.constructorName} remote fast-seek probe failed, falling back to full download`,
        {
          error: error instanceof Error ? error.message : String(error),
          ingredientId,
        },
      );
      return null;
    }
  }

  /**
   * Attempts HTTP range fast-seek extraction through an ephemeral loopback
   * proxy backed exclusively by `safeFetch`, forcing an explicit single-file
   * binary demuxer (`-f mov -enable_drefs 0` or `-f matroska`) so FFmpeg never
   * resolves remote DNS, invokes playlist demuxers, or follows external refs.
   * Preserves SSRF / destination-guard checks by rethrowing DestinationGuardError.
   */
  private async tryFastSeekRemoteFrame(
    videoUrl: string,
    thumbnailPath: string,
    timeInSeconds: number,
    ingredientId: string,
  ): Promise<boolean> {
    const demuxer = await this.probeSafeFastSeekDemuxer(videoUrl, ingredientId);
    if (!demuxer) {
      return false;
    }

    const safeSeekSeconds =
      Number.isFinite(timeInSeconds) && timeInSeconds >= 0 ? timeInSeconds : 0;
    const proxy = await startSafeRangeProxy(videoUrl);
    const demuxerArgs =
      demuxer === 'mov'
        ? ['-f', 'mov', '-enable_drefs', '0']
        : ['-f', 'matroska'];
    const args = [
      '-protocol_whitelist',
      'http,tcp',
      '-rw_timeout',
      String(FAST_SEEK_RW_TIMEOUT_US),
      '-reconnect',
      '0',
      ...demuxerArgs,
      '-ss',
      safeSeekSeconds.toString(),
      '-i',
      proxy.url,
      '-frames:v',
      '1',
      '-y',
      thumbnailPath,
    ];

    try {
      const captureResult = await this.runWithTimeout(
        this.ffmpegService.executeFFmpegCapture(args),
        FAST_SEEK_TIMEOUT_MS,
      );
      const ssrfError = proxy.getSsrfError();
      if (ssrfError) {
        throw ssrfError;
      }
      if (captureResult.code === 0) {
        const stats = await fs.promises.stat(thumbnailPath).catch(() => null);
        if (stats && stats.size > 0) {
          return true;
        }
      }
    } catch (error: unknown) {
      if (error instanceof DestinationGuardError) {
        throw error;
      }
      const ssrfError = proxy.getSsrfError();
      if (ssrfError) {
        throw ssrfError;
      }
      this.loggerService.warn(
        `${this.constructorName} remote fast-seek extraction failed, falling back to full download`,
        {
          error: error instanceof Error ? error.message : String(error),
          ingredientId,
        },
      );
    } finally {
      await proxy.close();
    }

    await fs.promises.unlink(thumbnailPath).catch(() => undefined);
    return false;
  }

  private async runWithTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error('Remote fast-seek thumbnail extraction timed out'));
      }, timeoutMs);
    });
    // Prevent unhandled rejection if the underlying capture settles after timeout.
    void promise.catch(() => undefined);
    try {
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async uploadThumbnail(
    thumbnailBuffer: Buffer,
    ingredientId: string,
    isCover: boolean,
  ): Promise<{ s3Key: string; publicUrl: string; uploadDuration: number }> {
    // A cover or preview must not overwrite the plain still stored under the
    // ingredient id, whether or not it carries a title.
    const isUniqueKey =
      Boolean(this.configService?.isAuthorizedMediaDeliveryEnabled) || isCover;
    const requestedKey = this.s3Service.generateS3Key(
      'thumbnails',
      isUniqueKey ? randomUUID() : ingredientId,
    );
    const uploadStartTime = Date.now();
    if (isSelfHostedDeployment()) {
      const s3Key = await this.storage.upload(
        thumbnailBuffer,
        requestedKey,
        'image/jpeg',
      );
      return {
        publicUrl: this.s3Service.getPublicUrl(s3Key),
        s3Key,
        uploadDuration: Date.now() - uploadStartTime,
      };
    }
    // Reused plain thumbnail keys overwrite the same S3 object on regeneration,
    // so they must use a revalidating cache policy instead of immutable.
    const uploaded = isUniqueKey
      ? await this.s3Service.uploadBuffer(
          requestedKey,
          thumbnailBuffer,
          'image/jpeg',
        )
      : await this.s3Service.uploadBuffer(
          requestedKey,
          thumbnailBuffer,
          'image/jpeg',
          REVALIDATING_CACHE_CONTROL,
        );
    const uploadDuration = Date.now() - uploadStartTime;
    if (this.configService?.isAuthorizedMediaDeliveryEnabled && !uploaded?.Key)
      throw new Error('Thumbnail upload returned no stored key');
    const s3Key = uploaded?.Key ?? requestedKey;
    const publicUrl = this.configService?.isAuthorizedMediaDeliveryEnabled
      ? await this.s3Service.getPresignedDownloadUrlForStoredKey(s3Key, 300)
      : this.s3Service.getPublicUrl(s3Key);
    return { s3Key, publicUrl, uploadDuration };
  }

  /**
   * Generate thumbnail from video S3 key
   * Convenience method that extracts ingredientId from S3 key or uses provided ID
   */
  generateThumbnailFromS3Key(
    s3Key: string,
    ingredientId: string,
    timeInSeconds?: number,
  ): Promise<string> {
    const videoUrl = this.s3Service.getPublicUrl(s3Key);
    return this.generateThumbnail(videoUrl, ingredientId, timeInSeconds);
  }
}
