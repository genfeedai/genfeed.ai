vi.mock('node:crypto', () => ({
  randomUUID: vi.fn(() => 'mock-uuid-1234'),
}));

import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type {
  CreateBatchHookRemixDto,
  CreateHookRemixDto,
} from '@api/endpoints/v1/hook-remix/dto/create-hook-remix.dto';
import { HookRemixService } from '@api/endpoints/v1/hook-remix/hook-remix.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { of, throwError } from 'rxjs';

describe('HookRemixService', () => {
  let service: HookRemixService;
  let ingredientsFindOneMock: ReturnType<typeof vi.fn>;
  let httpPostMock: ReturnType<typeof vi.fn>;
  let httpGetMock: ReturnType<typeof vi.fn>;

  const loggerMock = createMockLogger();

  const configMock = {
    get: vi.fn((key: string) => {
      const config: Record<string, string> = {
        GENFEEDAI_MICROSERVICES_FILES_URL: 'http://localhost:3012',
      };
      return config[key];
    }),
  };

  const userId = 'user_abc';
  const organizationId = testId('org');
  const brandId = testId('brand');
  const ctaIngredientId = testId('ingredient');

  const mockIngredient = {
    _id: ctaIngredientId,
    brand: brandId,
    cdnUrl: 'https://cdn.genfeed.ai/ingredients/cta.mp4',
    isDeleted: false,
    organization: organizationId,
  };

  const baseHookRemixDto: CreateHookRemixDto = {
    brandId,
    ctaIngredientId,
    youtubeUrl: 'https://youtube.com/watch?v=dQw4w9WgXcQ',
  } as CreateHookRemixDto;

  beforeEach(async () => {
    ingredientsFindOneMock = vi.fn();
    httpPostMock = vi.fn();
    httpGetMock = vi.fn();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HookRemixService,
        { provide: ConfigService, useValue: configMock },
        { provide: LoggerService, useValue: loggerMock },
        {
          provide: HttpService,
          useValue: { get: httpGetMock, post: httpPostMock },
        },
        {
          provide: IngredientsService,
          useValue: { findOne: ingredientsFindOneMock },
        },
      ],
    }).compile();

    service = module.get<HookRemixService>(HookRemixService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('createHookRemix', () => {
    it('should create a hook remix and return queued status', async () => {
      ingredientsFindOneMock.mockResolvedValue(mockIngredient);
      httpPostMock.mockReturnValue(of({ data: { jobId: 'server-job-id' } }));

      const result = await service.createHookRemix(
        baseHookRemixDto,
        userId,
        organizationId,
      );

      expect(result).toEqual({
        hookDurationSeconds: 3,
        jobId: 'server-job-id',
        status: 'queued',
        youtubeUrl: baseHookRemixDto.youtubeUrl,
      });
    });

    it.each([
      'https://169.254.169.254/latest/meta-data/',
      'https://attacker.example/video.mp4',
      'http://youtube.com/watch?v=abc',
    ])(
      'should refuse %s before touching the CTA or the files service',
      async (youtubeUrl) => {
        await expect(
          service.createHookRemix(
            { ...baseHookRemixDto, youtubeUrl },
            userId,
            organizationId,
          ),
        ).rejects.toThrow(BadRequestException);

        expect(ingredientsFindOneMock).not.toHaveBeenCalled();
        expect(httpPostMock).not.toHaveBeenCalled();
      },
    );

    it('should report failure when the files service says the remix failed', async () => {
      ingredientsFindOneMock.mockResolvedValue(mockIngredient);
      httpPostMock.mockReturnValue(
        of({ data: { error: 'Video unavailable', success: false } }),
      );

      await expect(
        service.createHookRemix(baseHookRemixDto, userId, organizationId),
      ).rejects.toThrow(new BadGatewayException('Video unavailable'));
    });

    it('should use default hookDurationSeconds of 3 when not provided', async () => {
      ingredientsFindOneMock.mockResolvedValue(mockIngredient);
      httpPostMock.mockReturnValue(of({ data: {} }));

      const result = await service.createHookRemix(
        { ...baseHookRemixDto },
        userId,
        organizationId,
      );

      expect(result.hookDurationSeconds).toBe(3);
    });

    it('should use custom hookDurationSeconds when provided', async () => {
      ingredientsFindOneMock.mockResolvedValue(mockIngredient);
      httpPostMock.mockReturnValue(of({ data: {} }));

      const result = await service.createHookRemix(
        { ...baseHookRemixDto, hookDurationSeconds: 7 },
        userId,
        organizationId,
      );

      expect(result.hookDurationSeconds).toBe(7);
    });

    it('should fall back to generated jobId when server returns none', async () => {
      ingredientsFindOneMock.mockResolvedValue(mockIngredient);
      httpPostMock.mockReturnValue(of({ data: {} }));

      const result = await service.createHookRemix(
        baseHookRemixDto,
        userId,
        organizationId,
      );

      expect(result.jobId).toBe('mock-uuid-1234');
    });

    it('should throw NotFoundException when CTA ingredient is not found', async () => {
      ingredientsFindOneMock.mockResolvedValue(null);

      await expect(
        service.createHookRemix(baseHookRemixDto, userId, organizationId),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException when ingredient has no cdnUrl', async () => {
      ingredientsFindOneMock.mockResolvedValue({
        ...mockIngredient,
        cdnUrl: null,
      });

      await expect(
        service.createHookRemix(baseHookRemixDto, userId, organizationId),
      ).rejects.toThrow(BadRequestException);
    });

    it('should propagate HTTP errors', async () => {
      ingredientsFindOneMock.mockResolvedValue(mockIngredient);
      httpPostMock.mockReturnValue(
        throwError(() => new Error('Files service down')),
      );

      await expect(
        service.createHookRemix(baseHookRemixDto, userId, organizationId),
      ).rejects.toThrow('Files service down');
    });

    it('should post to the correct files service URL', async () => {
      ingredientsFindOneMock.mockResolvedValue(mockIngredient);
      httpPostMock.mockReturnValue(of({ data: {} }));

      await service.createHookRemix(baseHookRemixDto, userId, organizationId);

      expect(httpPostMock).toHaveBeenCalledWith(
        'http://localhost:3012/v1/files/process/hook-remix',
        expect.objectContaining({
          brandId,
          ctaVideoUrl: mockIngredient.cdnUrl,
          organizationId,
          userId,
          youtubeUrl: baseHookRemixDto.youtubeUrl,
        }),
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });
  });

  describe('createBatchHookRemix', () => {
    const batchDto: CreateBatchHookRemixDto = {
      brandId,
      ctaIngredientId,
      labelPrefix: 'Remix',
      youtubeUrls: [
        'https://youtube.com/watch?v=abc',
        'https://youtube.com/watch?v=def',
      ],
    } as CreateBatchHookRemixDto;

    it('should queue all videos and return batch summary', async () => {
      ingredientsFindOneMock.mockResolvedValue(mockIngredient);
      httpPostMock.mockReturnValue(of({ data: { jobId: 'queued-id' } }));

      const result = await service.createBatchHookRemix(
        batchDto,
        userId,
        organizationId,
      );

      expect(result.total).toBe(2);
      expect(result.queued).toBe(2);
      expect(result.failed).toBe(0);
      expect(result.jobs).toHaveLength(2);
    });

    it('should refuse the whole batch when any url is not a supported host', async () => {
      await expect(
        service.createBatchHookRemix(
          {
            ...batchDto,
            youtubeUrls: [
              'https://youtube.com/watch?v=abc',
              'https://169.254.169.254/latest/meta-data/',
            ],
          },
          userId,
          organizationId,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(ingredientsFindOneMock).not.toHaveBeenCalled();
      expect(httpPostMock).not.toHaveBeenCalled();
    });

    it('should include batchId in result', async () => {
      ingredientsFindOneMock.mockResolvedValue(mockIngredient);
      httpPostMock.mockReturnValue(of({ data: {} }));

      const result = await service.createBatchHookRemix(
        batchDto,
        userId,
        organizationId,
      );

      expect(result.batchId).toBe('mock-uuid-1234');
    });

    it('should label jobs with prefix and index', async () => {
      ingredientsFindOneMock.mockResolvedValue(mockIngredient);
      httpPostMock.mockReturnValue(of({ data: {} }));

      await service.createBatchHookRemix(batchDto, userId, organizationId);

      const [firstCall, secondCall] = httpPostMock.mock.calls as [
        [string, Record<string, unknown>],
        [string, Record<string, unknown>],
      ];
      expect(firstCall[1].label).toBe('Remix 1');
      expect(secondCall[1].label).toBe('Remix 2');
    });

    it('should mark individual jobs as failed when HTTP throws', async () => {
      ingredientsFindOneMock.mockResolvedValue(mockIngredient);
      httpPostMock
        .mockReturnValueOnce(of({ data: {} }))
        .mockReturnValueOnce(throwError(() => new Error('Timeout')));

      const result = await service.createBatchHookRemix(
        batchDto,
        userId,
        organizationId,
      );

      expect(result.queued).toBe(1);
      expect(result.failed).toBe(1);
      const failedJob = result.jobs.find((j) => j.status === 'failed');
      expect(failedJob?.error).toBe('Timeout');
    });

    it('should mark a job failed when the files service reports the remix failed', async () => {
      ingredientsFindOneMock.mockResolvedValue(mockIngredient);
      httpPostMock
        .mockReturnValueOnce(of({ data: { jobId: 'a', success: true } }))
        .mockReturnValueOnce(
          of({ data: { error: 'Video unavailable', success: false } }),
        );

      const result = await service.createBatchHookRemix(
        batchDto,
        userId,
        organizationId,
      );

      expect(result.queued).toBe(1);
      expect(result.failed).toBe(1);
      expect(result.jobs.find((j) => j.status === 'failed')?.error).toBe(
        'Video unavailable',
      );
    });

    it('should throw NotFoundException when CTA ingredient is not found', async () => {
      ingredientsFindOneMock.mockResolvedValue(null);

      await expect(
        service.createBatchHookRemix(batchDto, userId, organizationId),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException when ingredient has no cdnUrl', async () => {
      ingredientsFindOneMock.mockResolvedValue({
        ...mockIngredient,
        cdnUrl: '',
      });

      await expect(
        service.createBatchHookRemix(batchDto, userId, organizationId),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('getJob', () => {
    const ownJob = {
      data: { organizationId },
      jobId: 'job-123',
      progress: 75,
      state: 'active',
    };

    it('should return the job when it belongs to the caller organization', async () => {
      httpGetMock.mockReturnValue(of({ data: ownJob }));

      const result = await service.getJob('job-123', organizationId);

      expect(result).toEqual(ownJob);
      expect(httpGetMock).toHaveBeenCalledWith(
        'http://localhost:3012/v1/files/job/job-123',
        expect.objectContaining({ timeout: expect.any(Number) }),
      );
    });

    it("should answer not found for another organization's job", async () => {
      httpGetMock.mockReturnValue(
        of({ data: { ...ownJob, data: { organizationId: 'another-org' } } }),
      );

      await expect(service.getJob('job-123', organizationId)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should answer not found for a job that carries no organization', async () => {
      httpGetMock.mockReturnValue(
        of({ data: { jobId: 'job-123', state: 'active' } }),
      );

      await expect(service.getJob('job-123', organizationId)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw when files service returns error', async () => {
      httpGetMock.mockReturnValue(throwError(() => new Error('Job not found')));

      await expect(
        service.getJob('bad-job-id', organizationId),
      ).rejects.toThrow('Job not found');
      expect(loggerMock.error).toHaveBeenCalled();
    });
  });
});
