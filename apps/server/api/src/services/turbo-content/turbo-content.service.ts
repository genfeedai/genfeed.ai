import { randomUUID } from 'node:crypto';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import type { SystemWorkflowActionRequest } from '@api/collections/workflows/system-workflow-runner.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { briefFallbackNotice } from '@api/services/harness/harness-brief.util';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import type { GeneratedContent } from '@api/services/skill-executor/interfaces/skill-executor.interfaces';
import { isExecutableSkillSlug } from '@api/services/skill-executor/skill-workflow-definition';
import type {
  QueuedTurboContentResult,
  TurboContentRequest,
  TurboContentResult,
} from '@api/services/turbo-content/interfaces/turbo-content.interfaces';
import {
  buildTurboContentWorkflowDefinitions,
  getTurboContentWorkflowId,
  TURBO_CONTENT_ACTION_IDS,
} from '@api/services/turbo-content/turbo-content-workflow-definition';
import { TURBO_RUN_COUNT_MAXIMUM } from '@genfeedai/contracts/constants';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  ForbiddenException,
  Injectable,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';

type TurboContentItem = TurboContentRequest & { itemIndex: number };

type ForEachResult = {
  count: number;
  results: Array<{ index: number; result: GeneratedContent }>;
};

@Traced()
@Injectable()
export class TurboContentService implements OnModuleInit {
  private readonly context = 'TurboContentService';

  constructor(
    private readonly brandsService: BrandsService,
    private readonly workflowRunner: SystemWorkflowRunnerService,
    private readonly workflowQueue: WorkflowExecutionQueueService,
    private readonly logger: LoggerService,
    @Optional()
    private readonly harnessGenerationService?: HarnessGenerationService,
  ) {}

  onModuleInit(): void {
    this.workflowRunner.registerAction(
      TURBO_CONTENT_ACTION_IDS.PLAN,
      async (request) => this.planTurboRunAction(request),
    );
    this.workflowRunner.registerAction(
      TURBO_CONTENT_ACTION_IDS.PREPARE_ITEM,
      async (request) => this.prepareItemAction(request),
    );
    this.workflowRunner.registerAction(
      TURBO_CONTENT_ACTION_IDS.RANK,
      async (request) => this.rankDraftsAction(request),
    );
    for (const definition of buildTurboContentWorkflowDefinitions()) {
      this.workflowRunner.registerWorkflow(definition);
    }
  }

  async queueTurboRun(
    request: TurboContentRequest,
    userId?: string,
  ): Promise<QueuedTurboContentResult> {
    await this.validateBrandOwnership(request.organizationId, request.brandId);
    if (!isExecutableSkillSlug(request.skillSlug)) {
      throw new NotFoundException(`Skill not found: ${request.skillSlug}`);
    }
    const canonicalId = getTurboContentWorkflowId(request.skillSlug);
    return this.workflowRunner.runWithRegisteredWorkflowModule(
      { canonicalId, organizationId: request.organizationId },
      () => this.queueAdmittedTurboRun(request, canonicalId, userId),
    );
  }

  private async queueAdmittedTurboRun(
    request: TurboContentRequest,
    canonicalId: string,
    userId?: string,
  ): Promise<QueuedTurboContentResult> {
    const jobId = await this.workflowQueue.queueSystemWorkflow(
      {
        actionType: canonicalId,
        canonicalId,
        inputValues: { request },
        organizationId: request.organizationId,
        source: 'TurboContentService.queueTurboRun',
        userId,
      },
      `turbo-content-${randomUUID()}`,
      { attempts: 1, dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE },
    );
    return { jobId, status: 'queued' };
  }

  private rankDrafts(drafts: GeneratedContent[]): GeneratedContent[] {
    const ranked = [...drafts]
      .sort((left, right) => {
        const rightConfidence = right.confidence ?? Number.NEGATIVE_INFINITY;
        const leftConfidence = left.confidence ?? Number.NEGATIVE_INFINITY;
        if (rightConfidence !== leftConfidence) {
          return rightConfidence - leftConfidence;
        }
        return right.content.length - left.content.length;
      })
      .map((draft, index) => ({
        ...draft,
        metadata: { ...draft.metadata, rank: index + 1 },
      }));

    this.logger.log(`${this.context} ranked drafts`, {
      rankedCount: ranked.length,
    });
    return ranked;
  }

  private planTurboRunAction(request: SystemWorkflowActionRequest): {
    items: TurboContentItem[];
    startedAt: number;
  } {
    const turboRunRequest = this.readTurboRunRequest(request.input.request);
    return {
      items: Array.from(
        { length: turboRunRequest.count },
        (_value, itemIndex) => ({
          ...turboRunRequest,
          itemIndex,
        }),
      ),
      startedAt: Date.now(),
    };
  }

  private async prepareItemAction(
    request: SystemWorkflowActionRequest,
  ): Promise<{
    context: {
      brandId: string;
      brandRulesNotice?: string;
      brandVoice: string;
      organizationId: string;
      platforms: string[];
    };
    params: Record<string, unknown>;
  }> {
    const item = this.readTurboRunItem(request.input.item);
    const params = item.params ?? {};
    const platform =
      typeof params.platform === 'string' ? params.platform : undefined;
    const { notice, text: brandVoice } = await this.resolveBrandVoice(
      item,
      request.context.userId,
      platform,
    );
    return {
      context: {
        brandId: item.brandId,
        ...(notice ? { brandRulesNotice: notice } : {}),
        brandVoice,
        organizationId: item.organizationId,
        platforms: [],
      },
      params,
    };
  }

  /**
   * The brand harness brief (voice, anti-examples from past rejections,
   * positive examples from approvals) so MCP-queued batches learn the same way
   * Turbo Project batches do. When the brand's own rules cannot be read the
   * default packs are used and the drafts carry a notice. Only a failure of the
   * lookup itself (such as a refused brand access) fails the item.
   */
  private async resolveBrandVoice(
    item: TurboContentItem,
    userId: string | undefined,
    platform: string | undefined,
  ): Promise<{ notice?: string; text: string }> {
    if (!this.harnessGenerationService) {
      return { text: '' };
    }
    const topic =
      typeof item.params?.topic === 'string'
        ? item.params.topic.slice(0, 200)
        : undefined;
    const brief = await this.harnessGenerationService.resolveTextBrief({
      brandId: item.brandId,
      contentType: 'post',
      organizationId: item.organizationId,
      platform,
      topic,
      userId,
    });
    const notice = briefFallbackNotice(brief);
    return {
      ...(notice ? { notice } : {}),
      text: this.harnessGenerationService.formatBrief(brief).trim(),
    };
  }

  private rankDraftsAction(
    request: SystemWorkflowActionRequest,
  ): TurboContentResult {
    const plan = this.readRecord(request.input.plan, 'plan');
    const batch = this.readForEachResult(request.input.batch);
    const drafts = batch.results
      .sort((left, right) => left.index - right.index)
      .map((entry) => entry.result);
    return {
      duration: Math.max(
        0,
        Date.now() - this.requiredNumber(plan.startedAt, 'startedAt'),
      ),
      results: this.rankDrafts(drafts),
      summary: {
        completed: drafts.length,
        failed: 0,
        total: batch.count,
      },
    };
  }

  private readTurboRunRequest(value: unknown): TurboContentRequest {
    const record = this.readRecord(value, 'request');
    const count = this.requiredNumber(record.count, 'count');
    if (
      !Number.isInteger(count) ||
      count < 1 ||
      count > TURBO_RUN_COUNT_MAXIMUM
    ) {
      throw new Error(
        `Turbo content count must be an integer from 1 to ${TURBO_RUN_COUNT_MAXIMUM}`,
      );
    }
    return {
      brandId: this.requiredString(record.brandId, 'brandId'),
      count,
      organizationId: this.requiredString(
        record.organizationId,
        'organizationId',
      ),
      params: this.readRecord(record.params, 'params', true),
      skillSlug: this.requiredString(record.skillSlug, 'skillSlug'),
    };
  }

  private readTurboRunItem(value: unknown): TurboContentItem {
    const request = this.readTurboRunRequest(value);
    const record = this.readRecord(value, 'item');
    return {
      ...request,
      itemIndex: this.requiredNumber(record.itemIndex, 'itemIndex'),
    };
  }

  private readForEachResult(value: unknown): ForEachResult {
    const record = this.readRecord(value, 'batch');
    if (!Array.isArray(record.results)) {
      throw new Error('Turbo content workflow requires generated results');
    }
    return {
      count: this.requiredNumber(record.count, 'count'),
      results: record.results.map((value, position) => {
        const entry = this.readRecord(value, `results[${position}]`);
        return {
          index: this.requiredNumber(entry.index, 'index'),
          result: this.readGeneratedContent(entry.result),
        };
      }),
    };
  }

  private readGeneratedContent(value: unknown): GeneratedContent {
    const record = this.readRecord(value, 'generated content');
    const platforms = Array.isArray(record.platforms)
      ? record.platforms.filter(
          (item): item is string => typeof item === 'string',
        )
      : [];
    return {
      content: this.requiredString(record.content, 'content'),
      ...(typeof record.confidence === 'number'
        ? { confidence: record.confidence }
        : {}),
      ...(Array.isArray(record.mediaUrls)
        ? {
            mediaUrls: record.mediaUrls.filter(
              (item): item is string => typeof item === 'string',
            ),
          }
        : {}),
      metadata: this.readRecord(record.metadata, 'metadata', true),
      platforms,
      skillSlug: this.requiredString(record.skillSlug, 'skillSlug'),
      type: this.requiredString(record.type, 'type'),
    };
  }

  private readRecord(
    value: unknown,
    field: string,
    optional = false,
  ): Record<string, unknown> {
    if (value === undefined && optional) {
      return {};
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`Turbo content workflow requires ${field}`);
    }
    return value as Record<string, unknown>;
  }

  private requiredNumber(value: unknown, field: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`Turbo content workflow requires numeric ${field}`);
    }
    return value;
  }

  private requiredString(value: unknown, field: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new Error(`Turbo content workflow requires ${field}`);
    }
    return value.trim();
  }

  private async validateBrandOwnership(
    organizationId: string,
    brandId: string,
  ): Promise<void> {
    const brand = await this.brandsService.findOneSelect(
      { id: brandId, organizationId },
      { organizationId: true },
    );
    if (!brand) {
      throw new NotFoundException('Brand', brandId);
    }
    if (brand.organizationId !== organizationId) {
      throw new ForbiddenException(
        'Brand does not belong to this organization',
      );
    }
  }
}
