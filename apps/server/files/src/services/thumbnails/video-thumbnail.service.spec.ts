const safeFetchMock = vi.hoisted(() => vi.fn());
vi.mock('@libs/security/destination-guard', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@libs/security/destination-guard')
  >()),
  safeFetch: safeFetchMock,
}));

import http from 'node:http';
import { Readable } from 'node:stream';
import { ConfigService } from '@files/config/config.service';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import {
  REVALIDATING_CACHE_CONTROL,
  S3Service,
} from '@files/services/s3/s3.service';
import { VideoThumbnailService } from '@files/services/thumbnails/video-thumbnail.service';
import { WatermarkExportService } from '@files/services/watermark-export/watermark-export.service';
import { LoggerService } from '@libs/logger/logger.service';
import { DestinationGuardError } from '@libs/security/destination-guard';
import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import sharp from 'sharp';
import type { Mocked } from 'vitest';

function httpRequest(
  url: string,
  headers: Record<string, string> = {},
): Promise<{
  body: Buffer;
  headers: http.IncomingHttpHeaders;
  status: number;
}> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () =>
        resolve({
          body: Buffer.concat(chunks),
          headers: res.headers,
          status: res.statusCode ?? 0,
        }),
      );
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

function createRangeProbeResponse(
  url: string,
  options: {
    status?: number;
    acceptRanges?: string | null;
    body?: Buffer;
  } = {},
) {
  const status = options.status ?? 206;
  const headers = new Headers();
  if (options.acceptRanges !== null) {
    headers.set('accept-ranges', options.acceptRanges ?? 'bytes');
  }
  if (options.body) {
    headers.set('content-length', String(options.body.byteLength));
    headers.set('content-type', 'video/mp4');
  }
  return {
    body: options.body
      ? Readable.toWeb(Readable.from([options.body]))
      : { cancel: vi.fn().mockResolvedValue(undefined) },
    headers,
    ok: status >= 200 && status < 300,
    status,
    url,
  };
}

async function writeStubJpeg(outputPath: string): Promise<void> {
  await sharp({
    create: {
      background: { b: 0, g: 0, r: 0 },
      channels: 3,
      height: 4,
      width: 4,
    },
  })
    .jpeg()
    .toFile(outputPath);
}

describe('VideoThumbnailService', () => {
  const config = { isAuthorizedMediaDeliveryEnabled: false };
  let service: VideoThumbnailService;
  let ffmpegService: Mocked<FFmpegService>;
  let s3Service: Mocked<S3Service>;
  const applyToImage = vi.fn(async (image: Buffer) => image);

  beforeEach(async () => {
    vi.clearAllMocks();
    config.isAuthorizedMediaDeliveryEnabled = false;
    safeFetchMock.mockImplementation(async (url: string) =>
      createRangeProbeResponse(url),
    );
    const mockFFmpegService = {
      cleanupTempFiles: vi.fn(),
      executeFFmpeg: vi.fn().mockResolvedValue(undefined),
      executeFFmpegCapture: vi
        .fn()
        .mockImplementation(async (args: string[]) => {
          const outputPath = args[args.length - 1];
          await writeStubJpeg(outputPath);
          return { code: 0, stderr: '', stdout: '' };
        }),
      extractFrame: vi
        .fn()
        .mockImplementation(async (_inputPath: string, outputPath: string) =>
          writeStubJpeg(outputPath),
        ),
      getTempPath: vi.fn((type: string, id: string) => `/tmp/${type}-${id}`),
    };

    const mockS3Service = {
      downloadFile: vi.fn().mockResolvedValue(undefined),
      getPresignedDownloadUrlForStoredKey: vi.fn(
        (key: string) => `https://s3.test/${key}?signature=grant`,
      ),
      downloadFromUrl: vi.fn().mockResolvedValue(undefined),
      generateS3Key: vi.fn((type: string, id: string) => `${type}/${id}`),
      getPublicUrl: vi.fn(
        (key: string) => `https://bucket.s3.amazonaws.com/${key}`,
      ),
      uploadBuffer: vi.fn().mockResolvedValue({
        ETag: 'etag',
        Key: 'thumbnails/test-id.jpg',
        Location: 'https://bucket.s3.amazonaws.com/thumbnails/test-id.jpg',
      }),
      uploadFile: vi.fn().mockResolvedValue({
        ETag: 'etag',
        Key: 'thumbnails/test-id.jpg',
        Location: 'https://bucket.s3.amazonaws.com/thumbnails/test-id.jpg',
      }),
    };

    const mockLoggerService: Mocked<LoggerService> = {
      debug: vi.fn(),
      error: vi.fn(),
      fatal: vi.fn(),
      isLevelEnabled: vi.fn(),
      log: vi.fn(),
      setContext: vi.fn(),
      setLogLevels: vi.fn(),
      verbose: vi.fn(),
      warn: vi.fn(),
    } as unknown as Mocked<LoggerService>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        { provide: ConfigService, useValue: config },
        VideoThumbnailService,
        {
          provide: FFmpegService,
          useValue: mockFFmpegService,
        },
        {
          provide: S3Service,
          useValue: mockS3Service,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
        {
          provide: WatermarkExportService,
          useValue: { applyToImage: applyToImage },
        },
      ],
    }).compile();

    service = module.get<VideoThumbnailService>(VideoThumbnailService);
    ffmpegService = module.get(FFmpegService);
    s3Service = module.get(S3Service);
  });

  it('randomizes thumbnail identity and returns the URL of the actual stored object when activated', async () => {
    config.isAuthorizedMediaDeliveryEnabled = true;
    s3Service.uploadBuffer.mockResolvedValueOnce({
      ETag: 'etag',
      Key: 'thumbnails/actual-stored-object.jpg',
      Location: 'https://cdn.test/thumb',
    });
    const result = await service.generateThumbnail(
      'https://example.com/video.mp4',
      'ingredient-id',
    );
    expect(s3Service.generateS3Key).toHaveBeenCalledWith(
      'thumbnails',
      expect.stringMatching(/^[a-f0-9-]{36}$/),
    );
    expect(result).toContain(
      'thumbnails/actual-stored-object.jpg?signature=grant',
    );
    expect(s3Service.getPresignedDownloadUrlForStoredKey).toHaveBeenCalledWith(
      'thumbnails/actual-stored-object.jpg',
      300,
    );
  });

  it('lays the brand signature over the cover, with or without a title', async () => {
    const signature = {
      insetXRatio: 0.096,
      insetYRatio: 0.235,
      logoStorageKey: 'logos/mark',
      opacity: 1,
      position: 'top-right' as const,
      sizeRatio: 0.067,
    };

    await service.generateThumbnail(
      'https://example.com/video.mp4',
      'ingredient-id',
      1,
      1080,
      undefined,
      true,
      { signature },
    );

    expect(applyToImage).toHaveBeenCalledWith(expect.any(Buffer), [signature]);
  });

  it('does not touch the watermark service for a cover without a signature', async () => {
    await service.generateThumbnail(
      'https://example.com/video.mp4',
      'ingredient-id',
      1,
      1080,
      'Ship the studio',
      true,
      { title: { fontFamily: 'INTER_BOLD' } },
    );

    expect(applyToImage).not.toHaveBeenCalled();
  });

  it('stores a titled cover under its own key so it never replaces the plain still', async () => {
    await service.generateThumbnail(
      'https://example.com/video.mp4',
      'ingredient-id',
      1,
      1080,
      'Ship the studio',
    );

    expect(s3Service.generateS3Key).toHaveBeenCalledWith(
      'thumbnails',
      expect.stringMatching(/^[a-f0-9-]{36}$/),
    );
  });

  it('stores an untitled cover preview under its own key', async () => {
    await service.generateThumbnail(
      'https://example.com/video.mp4',
      'ingredient-id',
      4,
      1080,
      undefined,
      true,
    );

    expect(s3Service.generateS3Key).toHaveBeenCalledWith(
      'thumbnails',
      expect.stringMatching(/^[a-f0-9-]{36}$/),
    );
  });

  it('keeps the ingredient id key for a plain still', async () => {
    await service.generateThumbnail(
      'https://example.com/video.mp4',
      'ingredient-id',
    );

    expect(s3Service.generateS3Key).toHaveBeenCalledWith(
      'thumbnails',
      'ingredient-id',
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('generateThumbnail', () => {
    it('routes fast-seek range requests through a token-authenticated loopback safeFetch proxy without exposing the remote URL to ffmpeg', async () => {
      const videoUrl = 'https://example.com/video.mp4';
      const ingredientId = 'test-id';
      const rangePayload = Buffer.from('partial-mp4-bytes');
      let capturedProxyUrl = '';

      safeFetchMock
        .mockResolvedValueOnce(createRangeProbeResponse(videoUrl))
        .mockResolvedValueOnce(
          createRangeProbeResponse(videoUrl, {
            body: rangePayload,
            status: 206,
          }),
        );

      ffmpegService.executeFFmpegCapture.mockImplementationOnce(
        async (args: string[]) => {
          const inputIndex = args.indexOf('-i');
          capturedProxyUrl = args[inputIndex + 1] ?? '';
          expect(capturedProxyUrl).toMatch(
            /^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{32}$/,
          );
          expect(args).not.toContain(videoUrl);

          const proxied = await httpRequest(capturedProxyUrl, {
            Range: 'bytes=0-16',
          });
          expect(proxied.status).toBe(206);
          expect(proxied.body.toString('utf8')).toBe('partial-mp4-bytes');

          const badTokenUrl = capturedProxyUrl.replace(
            /\/[a-f0-9]{32}$/,
            '/wrong-token',
          );
          const unauthorized = await httpRequest(badTokenUrl);
          expect(unauthorized.status).toBe(404);

          const outputPath = args[args.length - 1];
          await writeStubJpeg(outputPath);
          return { code: 0, stderr: '', stdout: '' };
        },
      );

      const thumbnailUrl = await service.generateThumbnail(
        videoUrl,
        ingredientId,
      );

      expect(safeFetchMock).toHaveBeenNthCalledWith(
        1,
        videoUrl,
        expect.objectContaining({
          headers: { Range: 'bytes=0-0' },
        }),
      );
      expect(safeFetchMock).toHaveBeenNthCalledWith(
        2,
        videoUrl,
        expect.objectContaining({
          headers: { Range: 'bytes=0-16' },
          method: 'GET',
        }),
      );
      expect(ffmpegService.executeFFmpegCapture).toHaveBeenCalledWith(
        expect.arrayContaining([
          '-protocol_whitelist',
          'file,http,tcp',
          '-reconnect',
          '0',
          '-ss',
          '1',
          '-i',
          capturedProxyUrl,
          '-frames:v',
          '1',
        ]),
      );
      expect(s3Service.downloadFromUrl).not.toHaveBeenCalled();
      expect(ffmpegService.extractFrame).not.toHaveBeenCalled();
      expect(s3Service.uploadBuffer).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(Buffer),
        'image/jpeg',
        REVALIDATING_CACHE_CONTROL,
      );
      expect(s3Service.uploadFile).not.toHaveBeenCalled();
      expect(thumbnailUrl).toContain('thumbnails/test-id');
      // Verify proxy server is closed after extraction completes.
      await expect(httpRequest(capturedProxyUrl)).rejects.toThrow();
    });

    it('falls back to downloading the full video when fast-seek ffmpeg exits non-zero', async () => {
      const videoUrl = 'https://example.com/video.mp4';
      ffmpegService.executeFFmpegCapture.mockResolvedValueOnce({
        code: 1,
        stderr: 'HTTP 416 range error',
        stdout: '',
      });

      const thumbnailUrl = await service.generateThumbnail(videoUrl, 'test-id');

      expect(ffmpegService.executeFFmpegCapture).toHaveBeenCalledTimes(1);
      expect(s3Service.downloadFromUrl).toHaveBeenCalledWith(
        videoUrl,
        expect.stringContaining('input.mp4'),
      );
      expect(ffmpegService.extractFrame).toHaveBeenCalledWith(
        expect.stringContaining('input.mp4'),
        expect.stringContaining('thumbnail.jpg'),
        1,
      );
      expect(thumbnailUrl).toContain('thumbnails/test-id');
    });

    it('falls back to downloading the full video when the remote server does not advertise range support', async () => {
      const videoUrl = 'https://example.com/no-range.mp4';
      safeFetchMock.mockResolvedValueOnce(
        createRangeProbeResponse(videoUrl, {
          acceptRanges: null,
          status: 200,
        }),
      );

      await service.generateThumbnail(videoUrl, 'test-id');

      expect(ffmpegService.executeFFmpegCapture).not.toHaveBeenCalled();
      expect(s3Service.downloadFromUrl).toHaveBeenCalledWith(
        videoUrl,
        expect.stringContaining('input.mp4'),
      );
      expect(ffmpegService.extractFrame).toHaveBeenCalledTimes(1);
    });

    it('preserves SSRF validation and fails closed without invoking ffmpeg or fallback download', async () => {
      safeFetchMock.mockRejectedValueOnce(
        new DestinationGuardError(
          'Destination resolves to a private or reserved address: 169.254.169.254',
        ),
      );

      await expect(
        service.generateThumbnail(
          'http://169.254.169.254/latest/meta-data',
          'test-id',
        ),
      ).rejects.toThrow(DestinationGuardError);

      expect(ffmpegService.executeFFmpegCapture).not.toHaveBeenCalled();
      expect(s3Service.downloadFromUrl).not.toHaveBeenCalled();
      expect(ffmpegService.extractFrame).not.toHaveBeenCalled();
    });

    it('uses a revalidating cache policy for reused plain keys and leaves unique cover/authorized keys immutable', async () => {
      await service.generateThumbnail(
        'https://example.com/video.mp4',
        'ingredient-reused',
      );
      expect(s3Service.uploadBuffer).toHaveBeenLastCalledWith(
        'thumbnails/ingredient-reused',
        expect.any(Buffer),
        'image/jpeg',
        REVALIDATING_CACHE_CONTROL,
      );

      await service.generateThumbnail(
        'https://example.com/video.mp4',
        'ingredient-reused',
        1,
        1080,
        'Title',
      );
      expect(s3Service.uploadBuffer).toHaveBeenLastCalledWith(
        expect.stringMatching(/^thumbnails\/[a-f0-9-]{36}$/),
        expect.any(Buffer),
        'image/jpeg',
      );

      config.isAuthorizedMediaDeliveryEnabled = true;
      await service.generateThumbnail(
        'https://example.com/video.mp4',
        'ingredient-reused',
      );
      expect(s3Service.uploadBuffer).toHaveBeenLastCalledWith(
        expect.stringMatching(/^thumbnails\/[a-f0-9-]{36}$/),
        expect.any(Buffer),
        'image/jpeg',
      );
    });

    it('rejects a traversal ingredient ID before requesting a temp path', async () => {
      await expect(
        service.generateThumbnail(
          'https://example.com/video.mp4',
          '../escaped',
        ),
      ).rejects.toThrow(BadRequestException);

      expect(ffmpegService.getTempPath).not.toHaveBeenCalled();
    });

    it('should use custom timeInSeconds', async () => {
      const videoUrl = 'https://example.com/video.mp4';
      const ingredientId = 'test-id';
      const timeInSeconds = 2;

      await service.generateThumbnail(videoUrl, ingredientId, timeInSeconds);

      expect(ffmpegService.getTempPath).toHaveBeenCalledWith(
        'thumbnail',
        ingredientId,
      );
      expect(ffmpegService.executeFFmpegCapture).toHaveBeenCalledWith(
        expect.arrayContaining([
          '-ss',
          '2',
          '-i',
          expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{32}$/),
        ]),
      );
    });

    it('cleans the two contained temp files after success without writing a resized temp file', async () => {
      await service.generateThumbnail(
        'https://example.com/video.mp4',
        'test-id',
      );

      expect(ffmpegService.cleanupTempFiles).toHaveBeenCalledWith(
        expect.stringContaining('input.mp4'),
        expect.stringContaining('thumbnail.jpg'),
      );
    });

    it('should use custom width and upload the jpeg buffer directly', async () => {
      const videoUrl = 'https://example.com/video.mp4';
      const ingredientId = 'test-id';
      const width = 1280;

      await service.generateThumbnail(videoUrl, ingredientId, 1, width);

      expect(s3Service.uploadBuffer).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(Buffer),
        'image/jpeg',
        REVALIDATING_CACHE_CONTROL,
      );
    });
  });

  describe('generateThumbnailFromS3Key', () => {
    it('should generate thumbnail from S3 key', async () => {
      const s3Key = 'videos/test-id';
      const ingredientId = 'test-id';

      await service.generateThumbnailFromS3Key(s3Key, ingredientId);

      expect(s3Service.getPublicUrl).toHaveBeenCalledWith(s3Key);
      expect(safeFetchMock).toHaveBeenCalledWith(
        `https://bucket.s3.amazonaws.com/${s3Key}`,
        expect.objectContaining({ headers: { Range: 'bytes=0-0' } }),
      );
      expect(ffmpegService.executeFFmpegCapture).toHaveBeenCalledWith(
        expect.arrayContaining([
          '-i',
          expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{32}$/),
        ]),
      );
    });
  });
});
