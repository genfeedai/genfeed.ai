import { randomUUID } from 'node:crypto';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type {
  CreateBatchHookRemixDto,
  CreateHookRemixDto,
} from '@api/endpoints/v1/hook-remix/dto/create-hook-remix.dto';
import { assertHookRemixSourceUrl } from '@api/endpoints/v1/hook-remix/hook-remix-source-url.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  FILES_REQUEST_TIMEOUT_MS,
  FilesRetryPolicy,
  sendFilesRequest,
} from '@api/services/files-microservice/client/files-request-retry.util';
import { filesServiceAuthHeaders } from '@libs/auth/files-service-key';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
} from '@nestjs/common';

@Traced()
@Injectable()
export class HookRemixService {
  private readonly filesServiceUrl: string;
  private readonly serviceName = this.constructor.name;

  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
    private readonly ingredientsService: IngredientsService,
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

  async createHookRemix(
    dto: CreateHookRemixDto,
    userId: string,
    organizationId: string,
  ) {
    assertHookRemixSourceUrl(dto.youtubeUrl);

    this.loggerService.log('Creating hook remix', {
      brandId: dto.brandId,
      service: this.serviceName,
      youtubeUrl: dto.youtubeUrl,
    });

    const ctaIngredient = await this.ingredientsService.findOne({
      id: dto.ctaIngredientId,
      brandId: dto.brandId,
      organizationId: organizationId,
    });

    if (!ctaIngredient) {
      throw new NotFoundException('CTA ingredient');
    }

    if (!ctaIngredient.cdnUrl) {
      throw new BadRequestException('CTA ingredient has no video URL');
    }

    const jobId = randomUUID();
    const hookDuration = dto.hookDurationSeconds ?? 3;

    try {
      const response = await sendFilesRequest(
        () =>
          this.httpService.post(
            `${this.filesServiceUrl}/v1/files/process/hook-remix`,
            {
              brandId: dto.brandId,
              ctaVideoUrl: ctaIngredient.cdnUrl,
              description: dto.description,
              hookDurationSeconds: hookDuration,
              jobId,
              label: dto.label,
              organizationId,
              userId,
              youtubeUrl: dto.youtubeUrl,
            },
            {
              headers: this.authHeaders(),
              timeout: FILES_REQUEST_TIMEOUT_MS.STANDARD,
            },
          ),
        { logger: this.loggerService, operation: 'createHookRemix' },
      );

      // The files service answers 200 with `success: false` when the remix
      // itself failed. Throwing makes the credits interceptor give the hold
      // back instead of settling it for a remix that produced nothing.
      if (response.data?.success === false) {
        throw new BadGatewayException(
          typeof response.data.error === 'string'
            ? response.data.error
            : 'Hook remix failed',
        );
      }

      return {
        hookDurationSeconds: hookDuration,
        jobId: response.data.jobId || jobId,
        status: 'queued',
        youtubeUrl: dto.youtubeUrl,
      };
    } catch (error: unknown) {
      this.loggerService.error(
        'Failed to create hook remix',
        error,
        this.serviceName,
      );
      throw error;
    }
  }

  async createBatchHookRemix(
    dto: CreateBatchHookRemixDto,
    userId: string,
    organizationId: string,
  ) {
    dto.youtubeUrls.forEach(assertHookRemixSourceUrl);

    this.loggerService.log('Creating batch hook remix', {
      brandId: dto.brandId,
      count: dto.youtubeUrls.length,
      service: this.serviceName,
    });

    const ctaIngredient = await this.ingredientsService.findOne({
      id: dto.ctaIngredientId,
      brandId: dto.brandId,
      organizationId: organizationId,
    });

    if (!ctaIngredient) {
      throw new NotFoundException('CTA ingredient');
    }

    if (!ctaIngredient.cdnUrl) {
      throw new BadRequestException('CTA ingredient has no video URL');
    }

    const batchId = randomUUID();
    const hookDuration = dto.hookDurationSeconds ?? 3;

    const jobs = await Promise.all(
      dto.youtubeUrls.map(async (youtubeUrl, index) => {
        const jobId = `${batchId}-${index}`;
        const label = dto.labelPrefix
          ? `${dto.labelPrefix} ${index + 1}`
          : undefined;

        try {
          const response = await sendFilesRequest(
            () =>
              this.httpService.post(
                `${this.filesServiceUrl}/v1/files/process/hook-remix`,
                {
                  batchId,
                  brandId: dto.brandId,
                  ctaVideoUrl: ctaIngredient.cdnUrl,
                  hookDurationSeconds: hookDuration,
                  jobId,
                  label,
                  organizationId,
                  userId,
                  youtubeUrl,
                },
                {
                  headers: this.authHeaders(),
                  timeout: FILES_REQUEST_TIMEOUT_MS.STANDARD,
                },
              ),
            { logger: this.loggerService, operation: 'createBatchHookRemix' },
          );

          // The files service answers 200 with `success: false` when the
          // remix itself failed, so only a clean answer counts as queued.
          if (response.data?.success === false) {
            return {
              error:
                typeof response.data.error === 'string'
                  ? response.data.error
                  : 'Hook remix failed',
              jobId,
              status: 'failed' as const,
              youtubeUrl,
            };
          }

          return {
            jobId: response.data.jobId || jobId,
            status: 'queued' as const,
            youtubeUrl,
          };
        } catch (error: unknown) {
          this.loggerService.error(
            `Failed to queue hook remix job for ${youtubeUrl}`,
            error,
            this.serviceName,
          );
          return {
            error: error instanceof Error ? error.message : 'Queue failed',
            jobId,
            status: 'failed' as const,
            youtubeUrl,
          };
        }
      }),
    );

    return {
      batchId,
      failed: jobs.filter((j) => j.status === 'failed').length,
      jobs,
      queued: jobs.filter((j) => j.status === 'queued').length,
      total: jobs.length,
    };
  }

  async getJob(jobId: string, organizationId: string) {
    try {
      const response = await sendFilesRequest(
        () =>
          this.httpService.get(
            `${this.filesServiceUrl}/v1/files/job/${jobId}`,
            {
              headers: this.authHeaders(),
              timeout: FILES_REQUEST_TIMEOUT_MS.QUICK,
            },
          ),
        {
          logger: this.loggerService,
          operation: 'getHookRemixJob',
          retryPolicy: FilesRetryPolicy.IDEMPOTENT,
        },
      );

      // The files service looks a job up by id alone, so the job's own
      // organization decides who may read it. A job with no organization is
      // refused too, and both answers match a job that does not exist.
      if (response.data?.data?.organizationId !== organizationId) {
        throw new NotFoundException('Hook remix job');
      }

      return response.data;
    } catch (error: unknown) {
      this.loggerService.error(
        `Failed to get hook remix job for ${jobId}`,
        error,
        this.serviceName,
      );
      throw error;
    }
  }
}
