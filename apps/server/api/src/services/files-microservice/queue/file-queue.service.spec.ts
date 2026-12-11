import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  FileProcessingJob,
  FileQueueService,
  JobResponse,
} from '@api/services/files-microservice/queue/file-queue.service';
import { YoutubeOAuth2Util } from '@api/shared/utils/youtube-oauth/youtube-oauth.util';
import { delegateFindOneSelect } from '@api-test/mocks/service.mocks';
import { PostVisibility } from '@genfeedai/contracts';
import type {
  IFrameInput,
  IJobStatusResponse,
} from '@genfeedai/contracts/interfaces';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { AxiosResponse } from 'axios';
import { of, throwError } from 'rxjs';

const httpResponse = <T>(data: T) => of({ data } as AxiosResponse<T>);

describe('FileQueueService', () => {
  let service: FileQueueService;
  let httpService: HttpService;
  let loggerService: LoggerService;

  const mockJob: FileProcessingJob = {
    ingredientId: testId('ingredient'),
    organizationId: testId('org'),
    params: { quality: 'high' },
    priority: 1,
    type: 'video-processing',
    userId: testId('user'),
  };

  const mockJobResponse: JobResponse = {
    ingredientId: testId('ingredient'),
    jobId: 'job_123',
    status: 'queued',
    type: 'video-processing',
  };

  beforeEach(async () => {
    const mockHttpService = {
      get: vi.fn(),
      post: vi.fn(),
    };

    const mockConfigService = {
      get: vi.fn().mockReturnValue('http://localhost:3012'),
    };

    const mockLoggerService = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };

    const mockCredentialsService = {
      findOne: vi.fn(),
      findOneSelect: delegateFindOneSelect(),
      patch: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FileQueueService,
        {
          provide: HttpService,
          useValue: mockHttpService,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
        {
          provide: LoggerService,
          useValue: mockLoggerService,
        },
        {
          provide: CredentialsService,
          useValue: mockCredentialsService,
        },
      ],
    }).compile();

    service = module.get<FileQueueService>(FileQueueService);
    httpService = module.get<HttpService>(HttpService);
    module.get<ConfigService>(ConfigService);
    loggerService = module.get<LoggerService>(LoggerService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('processVideo', () => {
    it('should process video job successfully', async () => {
      const mockResponse = { data: mockJobResponse };
      vi.spyOn(httpService, 'post').mockReturnValue(
        httpResponse(mockResponse.data),
      );

      const result = await service.processVideo(mockJob);

      expect(result).toEqual(mockJobResponse);
      expect(httpService.post).toHaveBeenCalledWith(
        'http://localhost:3012/v1/files/process/video',
        mockJob,
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });

    it('should handle video processing error', async () => {
      const error = new Error('Network error');
      vi.spyOn(httpService, 'post').mockReturnValue(throwError(() => error));

      await expect(service.processVideo(mockJob)).rejects.toThrow(
        'Network error',
      );
      expect(loggerService.error).toHaveBeenCalledWith(
        'Failed to queue video processing job',
        error,
      );
    });
  });

  describe('processImage', () => {
    it('should process image job successfully', async () => {
      const mockResponse = { data: mockJobResponse };
      vi.spyOn(httpService, 'post').mockReturnValue(
        httpResponse(mockResponse.data),
      );

      const result = await service.processImage(mockJob);

      expect(result).toEqual(mockJobResponse);
      expect(httpService.post).toHaveBeenCalledWith(
        'http://localhost:3012/v1/files/process/image',
        mockJob,
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });

    it('should handle image processing error', async () => {
      const error = new Error('Network error');
      vi.spyOn(httpService, 'post').mockReturnValue(throwError(() => error));

      await expect(service.processImage(mockJob)).rejects.toThrow(
        'Network error',
      );
      expect(loggerService.error).toHaveBeenCalledWith(
        'Failed to queue image processing job',
        error,
      );
    });
  });

  describe('processFile', () => {
    it('should process file job successfully', async () => {
      const mockResponse = { data: mockJobResponse };
      vi.spyOn(httpService, 'post').mockReturnValue(
        httpResponse(mockResponse.data),
      );

      const result = await service.processFile(mockJob);

      expect(result).toEqual(mockJobResponse);
      expect(httpService.post).toHaveBeenCalledWith(
        'http://localhost:3012/v1/files/process/file',
        mockJob,
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });

    it('should handle file processing error', async () => {
      const error = new Error('Network error');
      vi.spyOn(httpService, 'post').mockReturnValue(throwError(() => error));

      await expect(service.processFile(mockJob)).rejects.toThrow(
        'Network error',
      );
      expect(loggerService.error).toHaveBeenCalledWith(
        'Failed to queue file processing job',
        error,
      );
    });
  });

  describe('getJobStatus', () => {
    it('should get job status successfully', async () => {
      const jobId = 'job_123';
      const mockStatus = { progress: 50, state: 'processing' };
      const mockResponse = { data: mockStatus };
      vi.spyOn(httpService, 'get').mockReturnValue(
        httpResponse(mockResponse.data),
      );

      const result = await service.getJobStatus(jobId);

      expect(result).toEqual(mockStatus);
      expect(httpService.get).toHaveBeenCalledWith(
        'http://localhost:3012/v1/files/job/job_123',
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });

    it('should handle get job status error', async () => {
      const jobId = 'job_123';
      const error = new Error('Job not found');
      vi.spyOn(httpService, 'get').mockReturnValue(throwError(() => error));

      await expect(service.getJobStatus(jobId)).rejects.toThrow(
        'Job not found',
      );
      expect(loggerService.error).toHaveBeenCalledWith(
        'Failed to get job status for job_123',
        error,
      );
    });
  });

  describe('findJobStatus', () => {
    it('returns the status of a job the files service holds', async () => {
      vi.spyOn(httpService, 'get').mockReturnValue(
        httpResponse({ jobId: 'job_123', state: 'active' }),
      );
      await expect(service.findJobStatus('job_123')).resolves.toEqual({
        jobId: 'job_123',
        state: 'active',
      });
    });

    it('returns null when the files service no longer holds the job', async () => {
      vi.spyOn(httpService, 'get').mockReturnValue(
        throwError(() => ({ response: { status: 404 } })),
      );
      await expect(service.findJobStatus('job_123')).resolves.toBeNull();
      expect(loggerService.error).not.toHaveBeenCalled();
    });

    it('propagates other upstream failures', async () => {
      const error = { response: { status: 503 } };
      vi.spyOn(httpService, 'get').mockReturnValue(throwError(() => error));
      await expect(service.findJobStatus('job_123')).rejects.toBe(error);
    });
  });

  describe('cancelEditorRender', () => {
    it('requests cancellation from the files service', async () => {
      const cancellation = {
        jobId: 'job_123',
        requestedAt: '2026-07-19T00:00:00.000Z',
        status: 'cancellation-requested' as const,
      };
      vi.spyOn(httpService, 'post').mockReturnValue(httpResponse(cancellation));

      await expect(service.cancelEditorRender('job_123')).resolves.toEqual(
        cancellation,
      );
      expect(httpService.post).toHaveBeenCalledWith(
        'http://localhost:3012/v1/files/job/job_123/cancel',
        {},
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });

    it.each([
      [404, NotFoundException],
      [409, ConflictException],
    ])(
      'maps an upstream %i cancellation race to a domain exception',
      async (status, ExceptionType) => {
        vi.spyOn(httpService, 'post').mockReturnValue(
          throwError(() => ({ response: { status } })),
        );

        await expect(
          service.cancelEditorRender('job_123'),
        ).rejects.toBeInstanceOf(ExceptionType);
      },
    );
  });

  describe('waitForJob', () => {
    it('should wait for job completion', async () => {
      const jobId = 'job_123';
      const mockResult = { url: 'https://example.com/result.mp4' };
      const mockStatus = { result: mockResult, state: 'completed' };
      vi.spyOn(httpService, 'get').mockReturnValue(httpResponse(mockStatus));
      vi.spyOn(service, 'getJobStatus').mockResolvedValue(
        mockStatus as unknown as IJobStatusResponse,
      );

      const result = await service.waitForJob(jobId);

      expect(result).toEqual(mockResult);
    });

    it('should handle job failure', async () => {
      const jobId = 'job_123';
      const mockStatus = { failedReason: 'Processing error', state: 'failed' };

      vi.spyOn(service, 'getJobStatus').mockResolvedValue(
        mockStatus as unknown as IJobStatusResponse,
      );

      await expect(service.waitForJob(jobId)).rejects.toThrow(
        'Processing error',
      );
    });

    it('should handle job timeout', async () => {
      const jobId = 'job_123';
      const mockStatus = { state: 'processing' };

      vi.spyOn(service, 'getJobStatus').mockResolvedValue(
        mockStatus as unknown as IJobStatusResponse,
      );
      vi.spyOn(global, 'setTimeout').mockImplementation((callback) => {
        callback();
        return {} as ReturnType<typeof globalThis.setTimeout>;
      });

      await expect(service.waitForJob(jobId, 100)).rejects.toThrow(
        'Job timeout',
      );
    });
  });

  describe('getQueueStats', () => {
    it('should get queue statistics successfully', async () => {
      const mockStats = { completed: 100, pending: 5, processing: 2 };
      vi.spyOn(httpService, 'get').mockReturnValue(httpResponse(mockStats));

      const result = await service.getQueueStats();

      expect(result).toEqual(mockStats);
      expect(httpService.get).toHaveBeenCalledWith(
        'http://localhost:3012/v1/files/stats',
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });

    it('should handle get queue stats error', async () => {
      const error = new Error('Service unavailable');
      vi.spyOn(httpService, 'get').mockReturnValue(throwError(() => error));

      await expect(service.getQueueStats()).rejects.toThrow(
        'Service unavailable',
      );
      expect(loggerService.error).toHaveBeenCalledWith(
        'Failed to get queue statistics',
        error,
      );
    });
  });

  describe('addWatermark', () => {
    it('should add watermark to file', async () => {
      const ingredientId = testId('ingredient');
      const filePath = '/path/to/file.mp4';
      const text = 'Genfeed';
      const mockResponse = { data: mockJobResponse };

      vi.spyOn(httpService, 'post').mockReturnValue(
        httpResponse(mockResponse.data),
      );

      const result = await service.addWatermark(ingredientId, filePath, text);

      expect(result).toEqual(mockJobResponse);
      expect(httpService.post).toHaveBeenCalledWith(
        'http://localhost:3012/v1/files/process/file',
        expect.objectContaining({
          filePath,
          ingredientId,
          organizationId: 'system',
          params: {
            filePath,
            watermarkText: text,
          },
          type: 'add-watermark',
          userId: 'system',
        }),
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });
  });

  describe('createGif', () => {
    it('should create GIF from video', async () => {
      const ingredientId = testId('ingredient');
      const videoPath = '/path/to/video.mp4';
      const options = { duration: 5, fps: 10 };
      const mockResponse = { data: mockJobResponse };

      vi.spyOn(httpService, 'post').mockReturnValue(
        httpResponse(mockResponse.data),
      );

      const result = await service.createGif(ingredientId, videoPath, options);

      expect(result).toEqual(mockJobResponse);
      expect(httpService.post).toHaveBeenCalledWith(
        'http://localhost:3012/v1/files/process/video',
        expect.objectContaining({
          ingredientId,
          organizationId: 'system',
          params: {
            duration: 5,
            fps: 10,
            inputPath: videoPath,
          },
          type: 'video-to-gif',
          userId: 'system',
        }),
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });
  });

  describe('convertToPortrait', () => {
    it('should convert video to portrait format', async () => {
      const ingredientId = testId('ingredient');
      const videoPath = '/path/to/video.mp4';
      const dimensions = { height: 1920, width: 1080 };
      const mockResponse = { data: mockJobResponse };

      vi.spyOn(httpService, 'post').mockReturnValue(
        httpResponse(mockResponse.data),
      );

      const result = await service.convertToPortrait(
        ingredientId,
        videoPath,
        dimensions,
      );

      expect(result).toEqual(mockJobResponse);
      expect(httpService.post).toHaveBeenCalledWith(
        'http://localhost:3012/v1/files/process/video',
        expect.objectContaining({
          ingredientId,
          organizationId: 'system',
          params: {
            height: 1920,
            inputPath: videoPath,
            width: 1080,
          },
          type: 'convert-to-portrait',
          userId: 'system',
        }),
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });

    it('should use default dimensions when not provided', async () => {
      const ingredientId = testId('ingredient');
      const videoPath = '/path/to/video.mp4';
      const mockResponse = { data: mockJobResponse };

      vi.spyOn(httpService, 'post').mockReturnValue(
        httpResponse(mockResponse.data),
      );

      await service.convertToPortrait(ingredientId, videoPath);

      expect(httpService.post).toHaveBeenCalledWith(
        'http://localhost:3012/v1/files/process/video',
        expect.objectContaining({
          params: {
            height: 1920,
            inputPath: videoPath,
            width: 1080,
          },
        }),
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });
  });

  describe('prepareAllFiles', () => {
    it('should prepare all files for processing', async () => {
      const ingredientId = testId('ingredient');
      const frames = [{ id: 1 }, { id: 2 }] as unknown as IFrameInput[];
      const musicId = 'music_123';
      const mockResponse = { data: mockJobResponse };

      vi.spyOn(httpService, 'post').mockReturnValue(
        httpResponse(mockResponse.data),
      );

      const result = await service.prepareAllFiles(
        ingredientId,
        frames,
        musicId,
      );

      expect(result).toEqual(mockJobResponse);
      expect(httpService.post).toHaveBeenCalledWith(
        'http://localhost:3012/v1/files/process/file',
        expect.objectContaining({
          ingredientId,
          organizationId: 'system',
          params: {
            frames,
            musicId,
          },
          type: 'prepare-all-files',
          userId: 'system',
        }),
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });
  });

  describe('cleanupTempFiles', () => {
    it('should cleanup temporary files', async () => {
      const ingredientId = testId('ingredient');
      const delay = 5000;
      const mockResponse = { data: mockJobResponse };

      vi.spyOn(httpService, 'post').mockReturnValue(
        httpResponse(mockResponse.data),
      );

      const result = await service.cleanupTempFiles(ingredientId, delay);

      expect(result).toEqual(mockJobResponse);
      expect(httpService.post).toHaveBeenCalledWith(
        'http://localhost:3012/v1/files/process/file',
        expect.objectContaining({
          delay: 5000,
          ingredientId,
          organizationId: 'system',
          params: {
            isDeleteOutputEnabled: true,
          },
          type: 'cleanup-temp-files',
          userId: 'system',
        }),
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });
  });

  it('never sends an enabled queued YouTube upload for an unavailable tenant source', async () => {
    Object.defineProperty(service, 'configService', {
      value: { isAuthorizedMediaDeliveryEnabled: true },
    });
    const readSources = vi.fn().mockResolvedValue([]);
    Object.defineProperty(service, 'authorizedMediaUrls', {
      value: { readSources },
    });
    await expect(
      service.uploadYoutube({
        postId: 'post',
        credentialId: 'credential',
        ingredientId: 'foreign-video',
        organizationId: 'org',
        brandId: 'brand',
        userId: 'user',
        title: 'Video',
        description: '',
        visibility: PostVisibility.PUBLIC,
      } as never),
    ).rejects.toThrow();
    expect(readSources).toHaveBeenCalledWith('org', ['foreign-video']);
    expect(httpService.post).not.toHaveBeenCalled();
  });

  it('derives queued YouTube identity from the scoped record, ignoring supplied key fields', async () => {
    const canonicalKey = 'ingredients/videos/canonical%2F?.mp4';
    const readSources = vi
      .fn()
      .mockResolvedValue([
        { id: 'video', category: 'VIDEO', s3Key: canonicalKey },
      ]);
    const findOne = vi.fn().mockResolvedValue({
      id: 'credential',
      refreshToken: 'encrypted-fixture',
      accessToken: 'encrypted-fixture',
    });
    Object.defineProperty(service, 'configService', {
      value: { isAuthorizedMediaDeliveryEnabled: true, get: vi.fn() },
    });
    Object.defineProperty(service, 'authorizedMediaUrls', {
      value: { readSources },
    });
    Object.defineProperty(service, 'credentialsService', {
      value: { findOne, findOneSelect: delegateFindOneSelect() },
    });
    Object.defineProperty(service, 'refreshYoutubeToken', {
      value: vi.fn().mockResolvedValue({}),
    });
    const decrypt = vi
      .spyOn(EncryptionUtil, 'decrypt')
      .mockReturnValue('fixture-token');
    vi.mocked(httpService.post).mockReturnValue(httpResponse(mockJobResponse));
    try {
      await service.uploadYoutube({
        postId: 'post',
        credentialId: 'credential',
        ingredientId: 'video',
        organizationId: 'org',
        brandId: 'brand',
        userId: 'user',
        title: 'Video',
        description: '',
        visibility: PostVisibility.PUBLIC,
        sourceStorageKey: 'ingredients/videos/foreign-key.mp4',
      } as never);
      expect(readSources).toHaveBeenCalledWith('org', ['video']);
      expect(findOne).toHaveBeenCalledWith({
        id: 'credential',
        organizationId: 'org',
        isDeleted: false,
        isConnected: true,
      });
      expect(httpService.post).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          organizationId: 'org',
          sourceStorageKey: canonicalKey,
        }),
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    } finally {
      decrypt.mockRestore();
    }
  });
  describe('refreshYoutubeToken concurrent refresh', () => {
    it('keeps the channel connected when a peer refreshed only the access token', async () => {
      const findOne = vi.fn().mockResolvedValue({
        accessToken: 'peer-access',
        accessTokenExpiry: new Date(Date.now() + 3_600_000).toISOString(),
        id: 'credential',
        isConnected: true,
        refreshToken: 'same-refresh',
        updatedAt: new Date().toISOString(),
      });
      const patchIfUnchanged = vi.fn();
      Object.defineProperty(service, 'credentialsService', {
        value: { findOne, patch: vi.fn(), patchIfUnchanged },
      });
      const createClient = vi
        .spyOn(YoutubeOAuth2Util, 'createClient')
        .mockReturnValue({
          credentials: {},
          getAccessToken: vi.fn().mockRejectedValue(new Error('invalid_grant')),
          setCredentials: vi.fn(),
        } as never);

      try {
        const refreshed = await (
          service as unknown as {
            refreshYoutubeToken: (credential: {
              accessToken: string;
              id: string;
              organizationId: string;
              refreshToken: string;
            }) => Promise<{ access_token?: string | null }>;
          }
        ).refreshYoutubeToken({
          accessToken: 'old-access',
          id: 'credential',
          organizationId: 'org',
          refreshToken: 'same-refresh',
        });

        expect(refreshed.access_token).toBe('peer-access');
        expect(patchIfUnchanged).not.toHaveBeenCalled();
      } finally {
        createClient.mockRestore();
      }
    });
  });
});
