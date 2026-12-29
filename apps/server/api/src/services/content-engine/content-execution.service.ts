import { createHash } from 'node:crypto';
import { type ContentPlanItemDocument } from '@api/collections/content-plan-items/schemas/content-plan-item.schema';
import { ContentPlanItemsService } from '@api/collections/content-plan-items/services/content-plan-items.service';
import { ContentPlansService } from '@api/collections/content-plans/services/content-plans.service';
import { ReviewablePostsService } from '@api/collections/posts/services/reviewable-posts.service';
import { InsufficientCreditsException } from '@api/exceptions/business-logic.exception';
import { AgentContextAssemblyService } from '@api/services/agent-context-assembly/agent-context-assembly.service';
import { buildBrandVoiceText } from '@api/services/agent-context-assembly/brand-context-prompt-sections.util';
import { ContentOrchestrationService } from '@api/services/content-orchestration/content-orchestration.service';
import { PipelineStep } from '@api/services/content-orchestration/pipeline.interfaces';
import { SkillWorkflowService } from '@api/services/skill-executor/skill-executor.service';
import {
  ContentPlanItemStatus,
  ContentPlanItemType,
  ContentPlanStatus,
  type ImageTaskModel,
  type MusicTaskModel,
  type VideoTaskModel,
} from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface ExecutionResult {
  itemId: string;
  status: ContentPlanItemStatus;
  postId?: string;
  error?: string;
  /** Set when the item was refused because the wallet cannot cover it. */
  requiredCredits?: number;
}

@Traced()
@Injectable()
export class ContentExecutionService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly contentPlansService: ContentPlansService,
    private readonly contentPlanItemsService: ContentPlanItemsService,
    private readonly reviewablePostsService: ReviewablePostsService,
    private readonly skillWorkflowService: SkillWorkflowService,
    private readonly contentOrchestrationService: ContentOrchestrationService,
    private readonly contextAssemblyService: AgentContextAssemblyService,
    private readonly logger: LoggerService,
  ) {}

  async preparePlanExecution(
    organizationId: string,
    brandId: string,
    planId: string,
    userId: string,
  ): Promise<{
    baseInput: {
      brandId: string;
      organizationId: string;
      planId: string;
      userId: string;
    };
    brandId: string;
    items: Array<{ id: string }>;
    planId: string;
  }> {
    await this.contentPlansService.getByIdOrFail(
      organizationId,
      planId,
      brandId,
    );
    await this.contentPlansService.updateStatus(
      organizationId,
      planId,
      ContentPlanStatus.EXECUTING,
    );
    const items = await this.contentPlanItemsService.listPendingByPlan(
      organizationId,
      planId,
    );
    return {
      // `brandId` is duplicated at the top level because the finalize node
      // receives this whole object as its `state` input.
      baseInput: { brandId, organizationId, planId, userId },
      brandId,
      items: items.map((item) => ({ id: String(item.id) })),
      planId,
    };
  }

  async finalizePlanExecution(
    organizationId: string,
    brandId: string,
    planId: string,
    batch: unknown,
  ): Promise<{
    results: ExecutionResult[];
    summary: {
      total: number;
      completed: number;
      failed: number;
      paused: number;
    };
  }> {
    const results = this.readBatchResults(batch);
    const completed = results.filter(
      (result) => result.status === ContentPlanItemStatus.COMPLETED,
    ).length;
    const refusedCredits = results.flatMap((result) =>
      result.status === ContentPlanItemStatus.PENDING
        ? [result.requiredCredits ?? 0]
        : [],
    );
    const paused = refusedCredits.length;
    const failed = results.length - completed - paused;
    if (paused > 0) {
      await this.contentPlansService.pauseForUsage(
        organizationId,
        planId,
        Math.min(...refusedCredits),
      );
    } else {
      await this.contentPlansService.updateStatus(
        organizationId,
        planId,
        failed === results.length && results.length > 0
          ? ContentPlanStatus.ACTIVE
          : ContentPlanStatus.COMPLETED,
      );
    }
    this.logger.log(`${this.constructorName}: Plan execution completed`, {
      brandId,
      completed,
      failed,
      organizationId,
      paused,
      planId,
      total: results.length,
    });
    return {
      results,
      summary: { completed, failed, paused, total: results.length },
    };
  }

  async executeSingleItem(
    organizationId: string,
    brandId: string,
    planId: string,
    userId: string,
    itemId: string,
  ): Promise<ExecutionResult> {
    await this.contentPlansService.getByIdOrFail(
      organizationId,
      planId,
      brandId,
    );
    const item = await this.contentPlanItemsService.getByIdOrFail(
      organizationId,
      itemId,
      planId,
    );

    const result = await this.executeItem(
      organizationId,
      brandId,
      userId,
      item,
    );

    // An item that was already completed has been counted.
    if (
      result.status === ContentPlanItemStatus.COMPLETED &&
      item.status !== ContentPlanItemStatus.COMPLETED
    ) {
      await this.contentPlansService.incrementExecutedCount(
        organizationId,
        planId,
      );
    }

    return result;
  }

  private readBatchResults(value: unknown): ExecutionResult[] {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return [];
    }
    const results = (value as { results?: unknown }).results;
    if (!Array.isArray(results)) {
      return [];
    }
    return results.flatMap((entry) => {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        return [];
      }
      const result = (entry as { result?: unknown }).result;
      return result !== null &&
        typeof result === 'object' &&
        !Array.isArray(result)
        ? [result as ExecutionResult]
        : [];
    });
  }

  private async executeItem(
    organizationId: string,
    brandId: string,
    userId: string,
    item: ContentPlanItemDocument,
  ): Promise<ExecutionResult> {
    const itemId = String(item.id);

    await this.contentPlanItemsService.updateStatus(
      organizationId,
      itemId,
      ContentPlanItemStatus.EXECUTING,
    );

    try {
      const savedPost = await this.completeFromSavedPost(
        organizationId,
        brandId,
        itemId,
      );
      if (savedPost) {
        return savedPost;
      }

      if (item.type === ContentPlanItemType.SKILL) {
        return await this.executeSkillItem(
          organizationId,
          brandId,
          userId,
          item,
        );
      }

      return await this.executeMediaqueryItem(
        organizationId,
        brandId,
        userId,
        item,
      );
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown execution error';

      if (error instanceof InsufficientCreditsException) {
        // Nothing was generated or charged: the item waits for usage.
        await this.contentPlanItemsService.updateStatus(
          organizationId,
          itemId,
          ContentPlanItemStatus.PENDING,
        );
        this.logger.warn(`${this.constructorName}: Item waits for usage`, {
          brandId,
          itemId,
          organizationId,
        });
        return {
          error: errorMessage,
          itemId,
          requiredCredits: error.required,
          status: ContentPlanItemStatus.PENDING,
        };
      }

      await this.contentPlanItemsService.updateStatus(
        organizationId,
        itemId,
        ContentPlanItemStatus.FAILED,
        { error: errorMessage },
      );

      this.logger.error(
        `${this.constructorName}: Item execution failed: ${errorMessage}`,
        { brandId, itemId, organizationId },
      );

      return {
        error: errorMessage,
        itemId,
        status: ContentPlanItemStatus.FAILED,
      };
    }
  }

  /**
   * An item whose post was saved has already been generated and charged, so
   * running it again completes it with that post.
   */
  private async completeFromSavedPost(
    organizationId: string,
    brandId: string,
    itemId: string,
  ): Promise<ExecutionResult | null> {
    const post = await this.reviewablePostsService.findByIdempotencyKey(
      organizationId,
      brandId,
      this.postIdempotencyKey(itemId),
    );
    if (!post) {
      return null;
    }
    if (post.isDeleted) {
      throw new Error(
        'The post created from this item was deleted. Add a new item to create another one.',
      );
    }

    const postId = String(post.id);
    await this.contentPlanItemsService.updateStatus(
      organizationId,
      itemId,
      ContentPlanItemStatus.COMPLETED,
      { postId },
    );
    return { itemId, postId, status: ContentPlanItemStatus.COMPLETED };
  }

  private postIdempotencyKey(itemId: string): string {
    return `content-plan-item:${itemId}`;
  }

  /**
   * Running the same item again with the same inputs charges nothing more:
   * an item generated and charged whose post was not saved is not charged on
   * retry. An item edited since is new work and is charged.
   */
  private chargeScope(item: ContentPlanItemDocument): string {
    const inputs = createHash('sha256')
      .update(
        JSON.stringify({
          pipelineSteps: item.pipelineSteps ?? null,
          platforms: item.platforms ?? [],
          prompt: item.prompt ?? null,
          skillSlug: item.skillSlug ?? null,
          topic: item.topic ?? null,
          type: item.type,
        }),
      )
      .digest('hex');
    return `${this.postIdempotencyKey(String(item.id))}:${inputs}`;
  }

  private async executeSkillItem(
    organizationId: string,
    brandId: string,
    userId: string,
    item: ContentPlanItemDocument,
  ): Promise<ExecutionResult> {
    const itemId = String(item.id);
    const skillSlug = item.skillSlug ?? 'content-writing';
    const itemPlatforms = item.platforms ?? [];
    const itemPrompt = item.prompt ?? undefined;
    const itemTopic = item.topic ?? undefined;

    const result = await this.skillWorkflowService.execute(
      skillSlug,
      {
        brandId,
        brandVoice: await this.resolveBrandVoice(
          organizationId,
          brandId,
          userId,
        ),
        organizationId,
        platforms: itemPlatforms,
      },
      {
        platforms: itemPlatforms,
        prompt: itemPrompt,
        topic: itemTopic,
      },
      userId,
      { chargeScope: this.chargeScope(item) },
    );

    const post = await this.reviewablePostsService.create({
      brandId,
      confidence: result.draft.confidence,
      content: result.draft.content,
      generatedBy: `content-engine:${skillSlug}`,
      idempotencyKey: this.postIdempotencyKey(itemId),
      mediaUrls: result.draft.mediaUrls ?? [],
      metadata: {
        ...result.draft.metadata,
        contentPlanItemId: itemId,
        workflowExecutionId: result.executionId,
      },
      organizationId,
      platforms: itemPlatforms,
      skillSlug,
      type: result.draft.type,
      userId,
      workflowExecutionId: result.executionId,
    });

    const postId = String(post.id);

    await this.contentPlanItemsService.updateStatus(
      organizationId,
      itemId,
      ContentPlanItemStatus.COMPLETED,
      {
        confidence: result.draft.confidence,
        postId,
      },
    );

    return {
      itemId,
      postId,
      status: ContentPlanItemStatus.COMPLETED,
    };
  }

  /**
   * The brand voice the agent is given, from the same assembled brand context
   * (identity and guidance layers only). Empty when the brand has no voice.
   */
  private async resolveBrandVoice(
    organizationId: string,
    brandId: string,
    userId: string,
  ): Promise<string> {
    const context = await this.contextAssemblyService.assembleContext({
      brandId,
      layers: {
        brandGuidance: true,
        brandIdentity: true,
        brandKnowledge: false,
        brandMemory: false,
        missingBrandContext: false,
        performancePatterns: false,
        ragContext: false,
        recentPosts: false,
      },
      organizationId,
      userId,
    });
    return context ? buildBrandVoiceText(context) : '';
  }

  private async executeMediaqueryItem(
    organizationId: string,
    brandId: string,
    userId: string,
    item: ContentPlanItemDocument,
  ): Promise<ExecutionResult> {
    const itemId = String(item.id);
    const itemPlatforms = item.platforms ?? [];
    const itemPrompt = item.prompt ?? undefined;

    if (!item.pipelineSteps || item.pipelineSteps.length === 0) {
      throw new Error(
        'Media pipeline item requires at least one pipeline step',
      );
    }

    const reviewContent = [
      item.prompt,
      item.topic,
      ...item.pipelineSteps.flatMap((step) => [
        step.prompt,
        step.text,
        step.imageUrl,
      ]),
    ]
      .find(
        (candidate): candidate is string =>
          typeof candidate === 'string' && candidate.trim().length > 0,
      )
      ?.trim();
    if (!reviewContent) {
      throw new Error('Media pipeline item requires non-empty content');
    }

    const steps: PipelineStep[] = item.pipelineSteps.map((step) => {
      switch (step.type) {
        case 'text-to-image':
          return {
            aspectRatio: step.aspectRatio,
            model: step.model as ImageTaskModel,
            prompt: step.prompt ?? itemPrompt,
            type: 'text-to-image' as const,
          };
        case 'image-to-video':
          return {
            aspectRatio: step.aspectRatio,
            duration: step.duration,
            imageUrl: step.imageUrl,
            model: step.model as VideoTaskModel,
            prompt: step.prompt,
            type: 'image-to-video' as const,
          };
        case 'text-to-speech':
          return {
            model: step.model as MusicTaskModel,
            text: step.text ?? itemPrompt,
            type: 'text-to-speech' as const,
            voiceId: step.voiceId ?? '',
          };
        case 'text-to-music':
          return {
            duration: step.duration,
            model: step.model,
            prompt: step.prompt ?? itemPrompt,
            type: 'text-to-music' as const,
          };
        default:
          return {
            model: step.model as ImageTaskModel,
            prompt: step.prompt ?? itemPrompt,
            type: 'text-to-image' as const,
          };
      }
    });

    // Content-plan items store no persona, so the run acts as the brand
    // alone and publishes nothing (`publishMode: 'none'`).
    const pipelineResult =
      await this.contentOrchestrationService.generateAndPublish(
        {
          brandId,
          organizationId,
          platforms: itemPlatforms,
          prompt: itemPrompt,
          publishMode: 'none',
          steps,
          userId,
        },
        { chargeScope: this.chargeScope(item) },
      );

    if (pipelineResult.status === 'failed') {
      const errorMsg =
        pipelineResult.steps[0]?.error?.message ?? 'Pipeline execution failed';
      throw new Error(errorMsg);
    }

    // `postIds` is optional on PipelineResultV2 — a run that published nothing
    // omits it entirely, so read it defensively and fall through to creating a
    // reviewable post rather than assuming the array exists.
    const existingPostId = pipelineResult.postIds?.[0];
    const postId = existingPostId
      ? String(
          (
            await this.reviewablePostsService.requireOwnedPost(
              String(existingPostId),
              organizationId,
              brandId,
            )
          ).id,
        )
      : String(
          (
            await this.reviewablePostsService.create({
              brandId,
              content: reviewContent,
              generatedBy: 'content-engine:media-pipeline',
              idempotencyKey: this.postIdempotencyKey(itemId),
              mediaUrls: pipelineResult.steps
                .filter((step) => step.result?.url)
                .map((step) => step.result?.url)
                .filter((url): url is string => Boolean(url)),
              metadata: {
                contentPlanItemId: itemId,
                pipelineStatus: pipelineResult.status,
              },
              organizationId,
              platforms: itemPlatforms,
              skillSlug: 'media-pipeline',
              type: 'media',
              userId,
            })
          ).id,
        );

    await this.contentPlanItemsService.updateStatus(
      organizationId,
      itemId,
      ContentPlanItemStatus.COMPLETED,
      { postId },
    );

    return {
      itemId,
      postId,
      status: ContentPlanItemStatus.COMPLETED,
    };
  }
}
