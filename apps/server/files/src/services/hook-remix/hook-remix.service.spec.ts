import path from 'node:path';
import { ConfigService } from '@files/config/config.service';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import type { HookRemixJobData } from '@files/services/hook-remix/hook-remix.interfaces';
import { HookRemixService } from '@files/services/hook-remix/hook-remix.service';
import { UploadService } from '@files/services/upload/upload.service';
import { YtDlpService } from '@files/services/ytdlp/ytdlp.service';
import { LoggerService } from '@libs/logger/logger.service';
import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

vi.mock('@libs/security/destination-guard', () => ({
  safeFetch: (input: string | URL, init?: RequestInit) =>
    globalThis.fetch(input, init),
}));

vi.mock('node:fs', () => ({
  default: {
    existsSync: vi.fn().mockReturnValue(false),
    mkdirSync: vi.fn(),
    rmSync: vi.fn(),
    writeFileSync: vi.fn(),
  },
  existsSync: vi.fn().mockReturnValue(false),
  mkdirSync: vi.fn(),
  rmSync: vi.fn(),
  writeFileSync: vi.fn(),
}));

global.fetch = vi.fn();

describe('HookRemixService', () => {
  const config = { isAuthorizedMediaDeliveryEnabled: false };
  let service: HookRemixService;
  let ytDlpService: { downloadVideo: ReturnType<typeof vi.fn> };
  let ffmpegService: {
    concatenateVideos: ReturnType<typeof vi.fn>;
    trimVideo: ReturnType<typeof vi.fn>;
  };
  let uploadService: { uploadToS3: ReturnType<typeof vi.fn> };
  let logger: {
    error: ReturnType<typeof vi.fn>;
    log: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };

  const baseJobData: HookRemixJobData = {
    brandId: 'brand-1',
    ctaVideoUrl: 'https://cdn.example.com/cta.mp4',
    hookDurationSeconds: 10,
    jobId: 'job-abc123',
    organizationId: 'org-1',
    userId: 'user-1',
    youtubeUrl: 'https://youtube.com/watch?v=test',
  };

  const mockUploadResult = {
    duration: 15,
    height: 1080,
    publicUrl: 'https://s3.example.com/org-1/hook-remix/job-abc123.mp4',
    size: 1024000,
    width: 1920,
  };

  beforeEach(async () => {
    config.isAuthorizedMediaDeliveryEnabled = false;
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        { provide: ConfigService, useValue: config },
        HookRemixService,
        {
          provide: YtDlpService,
          useValue: {
            downloadVideo: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: FFmpegService,
          useValue: {
            concatenateVideos: vi.fn().mockResolvedValue(undefined),
            trimVideo: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: UploadService,
          useValue: {
            uploadToS3: vi.fn().mockResolvedValue(mockUploadResult),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
      ],
    }).compile();

    service = module.get(HookRemixService);
    ytDlpService = module.get(YtDlpService);
    ffmpegService = module.get(FFmpegService);
    uploadService = module.get(UploadService);
    logger = module.get(LoggerService);

    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      arrayBuffer: vi.fn().mockResolvedValue(new ArrayBuffer(8)),
      ok: true,
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('randomizes the job output token and returns the actual stored key when activated', async () => {
    config.isAuthorizedMediaDeliveryEnabled = true;
    uploadService.uploadToS3.mockResolvedValueOnce({
      ...mockUploadResult,
      s3Key: 'ingredients/hook-remix/actual-hook-object',
    });
    const result = await service.processHookRemix(baseJobData);
    expect(uploadService.uploadToS3).toHaveBeenCalledWith(
      expect.stringMatching(/^org-1\/hook-remix\/[a-f0-9-]{36}\.mp4$/),
      'hook-remix',
      expect.any(Object),
    );
    expect(result.s3Key).toBe('ingredients/hook-remix/actual-hook-object');
  });

  it.each([
    'https://169.254.169.254/latest/meta-data/',
    'http://localhost:3012/v1/files/job/1',
    'https://www.youtube.com.attacker.example/watch?v=x',
    'https://user@www.youtube.com/watch?v=x',
    'file:///etc/passwd',
    'not a url',
  ])('refuses %s before downloading anything', async (youtubeUrl) => {
    await expect(
      service.processHookRemix({ ...baseJobData, youtubeUrl }),
    ).rejects.toThrow();

    expect(ytDlpService.downloadVideo).not.toHaveBeenCalled();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('processHookRemix', () => {
    it('downloads the source YouTube video', async () => {
      await service.processHookRemix(baseJobData);
      expect(ytDlpService.downloadVideo).toHaveBeenCalledWith(
        baseJobData.youtubeUrl,
        path.join(
          FILES_TMP_ROOT,
          'hook-remix',
          baseJobData.jobId,
          'source.mp4',
        ),
        { maxFileSize: '500M' },
      );
    });

    it('rejects a traversal job ID before touching the filesystem', async () => {
      await expect(
        service.processHookRemix({ ...baseJobData, jobId: '../escape' }),
      ).rejects.toThrow(BadRequestException);

      expect(ytDlpService.downloadVideo).not.toHaveBeenCalled();
    });

    it('accepts a legitimate job ID under the fixed nested root', async () => {
      await service.processHookRemix(baseJobData);

      expect(ytDlpService.downloadVideo).toHaveBeenCalledWith(
        baseJobData.youtubeUrl,
        path.join(
          FILES_TMP_ROOT,
          'hook-remix',
          baseJobData.jobId,
          'source.mp4',
        ),
        { maxFileSize: '500M' },
      );
    });

    it('trims video to specified hook duration', async () => {
      await service.processHookRemix(baseJobData);
      expect(ffmpegService.trimVideo).toHaveBeenCalledWith(
        expect.stringContaining('source.mp4'),
        expect.stringContaining('hook.mp4'),
        0,
        baseJobData.hookDurationSeconds,
      );
    });

    it('concatenates hook and CTA clips', async () => {
      await service.processHookRemix(baseJobData);
      expect(ffmpegService.concatenateVideos).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.stringContaining('hook.mp4'),
          expect.stringContaining('cta.mp4'),
        ]),
        expect.stringContaining('output.mp4'),
      );
    });

    it('uploads the final video to S3', async () => {
      await service.processHookRemix(baseJobData);
      expect(uploadService.uploadToS3).toHaveBeenCalledWith(
        `${baseJobData.organizationId}/hook-remix/${baseJobData.jobId}.mp4`,
        'hook-remix',
        expect.objectContaining({ type: 'file' }),
      );
    });

    it('returns success result with S3 URL', async () => {
      const result = await service.processHookRemix(baseJobData);
      expect(result.success).toBe(true);
      expect(result.s3Url).toBe(mockUploadResult.publicUrl);
    });

    it('returns failure result when download fails', async () => {
      ytDlpService.downloadVideo.mockRejectedValue(
        new Error('Video unavailable'),
      );
      const result = await service.processHookRemix(baseJobData);
      expect(result.success).toBe(false);
      expect(result.error).toBe('Video unavailable');
    });

    it('returns failure result when CTA download returns non-ok response', async () => {
      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      });
      const result = await service.processHookRemix(baseJobData);
      expect(result.success).toBe(false);
      expect(result.error).toContain('Failed to download CTA clip');
    });

    it('logs error when processing fails', async () => {
      ytDlpService.downloadVideo.mockRejectedValue(new Error('Timeout'));
      await service.processHookRemix(baseJobData);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('[HookRemix] Failed'),
        expect.any(Error),
      );
    });
  });
});
