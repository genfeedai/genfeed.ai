import { SocialSourceHistoryImportService } from '@api/collections/social-sources/services/social-source-history-import.service';
import {
  buildSocialSourceHistoryImportWorkflowDefinition,
  SOCIAL_SOURCE_HISTORY_IMPORT_ACTION_IDS,
} from '@api/collections/social-sources/services/social-source-history-import-workflow-definition';
import { SocialSourcesService } from '@api/collections/social-sources/services/social-sources.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { scopedWhere } from '@api/index';
import { isHandledSourceSyncRejection } from '@api/services/source-collector/source-collection-failed.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { SocialSourceHistoryImportWorkflowInput } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, type OnModuleInit } from '@nestjs/common';

interface HistoryImportRunResult {
  failure?: string;
  importedCount: number;
  provider: string | null;
  rejectedCount: number;
  sourceId: string;
}

/**
 * Executes the own-account history import system workflow. Registered in the
 * API and worker processes alike; the queue decides where a run lands.
 */
@Traced()
@Injectable()
export class SocialSourceHistoryImportWorkflowService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly historyImport: SocialSourceHistoryImportService,
    private readonly socialSourcesService: SocialSourcesService,
    private readonly runner: SystemWorkflowRunnerService,
    private readonly logger: LoggerService,
  ) {}

  onModuleInit(): void {
    this.runner.registerAction(
      SOCIAL_SOURCE_HISTORY_IMPORT_ACTION_IDS.RUN,
      ({ input }) =>
        this.run(input.request as SocialSourceHistoryImportWorkflowInput),
    );
    this.runner.registerWorkflow(
      buildSocialSourceHistoryImportWorkflowDefinition(),
    );
  }

  async run(
    request: SocialSourceHistoryImportWorkflowInput,
  ): Promise<HistoryImportRunResult> {
    const source = await this.prisma.socialSource.findFirst({
      where: scopedWhere(request.organizationId, {
        brandId: request.brandId,
        id: request.sourceId,
      }),
    });
    if (!source) {
      throw new Error(
        `Own-account source ${request.sourceId} is not available for history import`,
      );
    }

    await this.historyImport.markRunning(source);
    const since = new Date(
      Date.now() - request.windowDays * 24 * 60 * 60 * 1000,
    );

    try {
      const result = await this.socialSourcesService.importHistory(source, {
        limit: request.limit,
        since,
      });
      await this.historyImport.markCompleted(source, {
        importedCount: result.count,
        provider: result.provider ?? null,
        rejectedCount: result.rejectedCount,
      });
      this.logger.log('Social account history import completed', {
        importedCount: result.count,
        provider: result.provider,
        sourceId: source.id,
      });
      return {
        importedCount: result.count,
        provider: result.provider ?? null,
        rejectedCount: result.rejectedCount,
        sourceId: source.id,
      };
    } catch (error: unknown) {
      const message =
        (error as Error)?.message ?? 'Social account history import failed';
      await this.historyImport.markFailed(source, message);
      // Every collector rejecting the read (403 spend cap / forbidden, 401
      // disconnected, 402 quota, 429 rate-limit) is an expected upstream state.
      // `markFailed` already recorded the reason on the source, so degrade
      // gracefully instead of failing the workflow node into Sentry.
      if (isHandledSourceSyncRejection(error)) {
        this.logger.warn('Social account history import skipped', {
          error: message,
          sourceId: source.id,
        });
        return {
          failure: message,
          importedCount: 0,
          provider: null,
          rejectedCount: 0,
          sourceId: source.id,
        };
      }
      throw error;
    }
  }
}
