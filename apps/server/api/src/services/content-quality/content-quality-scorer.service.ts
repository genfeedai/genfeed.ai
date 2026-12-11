import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { resolveOptionalProvider } from '@api/helpers/utils/module-ref/resolve-optional-provider.util';
import { BrandVideoContextService } from '@api/services/content-quality/brand-video-context.service';
import {
  buildTextScoringPrompt,
  buildVideoScoringPrompt,
  IMAGE_SCORING_PROMPT,
  TEXT_SCORING_PROMPT,
  VISION_RUBRIC_PROMPT,
} from '@api/services/content-quality/content-quality-scorer.prompts';
import {
  FIRST_MIDDLE_LAST_POSITIONS,
  VideoFrameSamplerService,
} from '@api/services/content-quality/video-frame-sampler.service';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import type { OpenRouterMessage } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { QualityStatus } from '@genfeedai/contracts';
import {
  CONTENT_QUALITY_SCORING_SCHEMA_NAME,
  CONTENT_QUALITY_VISION_SCORING_SCHEMA_NAME,
  type ContentQualityScoring,
  type ContentQualityVisionScoring,
  contentQualityScoringSchema,
  contentQualityVisionScoringSchema,
} from '@genfeedai/contracts/api-types/contracts';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { readIngredientMediaUrl } from '@libs/media/media-url.util';
import { Traced } from '@libs/tracing/traced';
import {
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

export interface ContentQualityResult {
  score: number; // 1-10
  category: 'excellent' | 'good' | 'needs_work' | 'poor';
  feedback: string[];
  suggestions: string[];
  contentType: string;
  observation?: {
    method: 'sampled-frames';
    frameSeconds: number[];
    unassessed: string[];
    isDecisionGrade: false;
  };
}

export interface QualityScoreResult {
  score: number;
  feedback: string[];
  status: QualityStatus;
}

@Traced()
@Injectable()
export class ContentQualityScorerService {
  private readonly constructorName = String(this.constructor.name);
  private readonly defaultModel: string;

  constructor(
    private readonly logger: LoggerService,
    private readonly llmDispatcherService: LlmDispatcherService,
    @Optional()
    private readonly ingredientsService: IngredientsService,
    @Optional()
    private readonly postsService: PostsService,
    @Optional()
    private readonly harnessGenerationService?: HarnessGenerationService,
    @Optional()
    private readonly moduleRef?: ModuleRef,
    @Optional()
    private readonly videoFrameSampler?: VideoFrameSamplerService,
    @Optional()
    private readonly brandVideoContextService?: BrandVideoContextService,
  ) {
    this.defaultModel = LLM_DEFAULTS.background;
  }

  private async resolveHarnessScoringContext(
    context: Record<string, unknown> | undefined,
  ): Promise<string | undefined> {
    const harnessGenerationService = this.resolveHarnessGenerationService();
    if (!harnessGenerationService || !context) {
      return undefined;
    }
    const brandId =
      typeof context.brandId === 'string' ? context.brandId : undefined;
    const organizationId =
      typeof context.organizationId === 'string'
        ? context.organizationId
        : undefined;
    if (!brandId || !organizationId) {
      return undefined;
    }
    const contentTypeRaw =
      typeof context.contentType === 'string' ? context.contentType : 'image';
    const contentType =
      contentTypeRaw === 'video'
        ? 'video'
        : contentTypeRaw === 'ad-creative'
          ? 'ad-creative'
          : 'image';
    const userId = typeof context.userId === 'string' ? context.userId : '';
    const brief = await harnessGenerationService.resolveBrief({
      userId,
      brandId,
      contentType,
      objective: 'engagement',
      organizationId,
    });
    const formatted = harnessGenerationService.formatBrief(brief);
    return formatted || undefined;
  }

  private resolveHarnessGenerationService():
    | HarnessGenerationService
    | undefined {
    if (this.harnessGenerationService) {
      return this.harnessGenerationService;
    }
    return resolveOptionalProvider(this.moduleRef, HarnessGenerationService);
  }

  /**
   * Score content quality by ID and type.
   */
  async scoreText(
    text: string,
    contentType: string,
    harnessCriteria?: string,
  ): Promise<ContentQualityResult> {
    const result = await this.callTextModel(
      buildTextScoringPrompt(text, harnessCriteria),
    );
    return this.buildResult(result, contentType);
  }

  async scoreContent(
    contentId: string,
    contentType: string,
    context?: string,
    organizationId?: string,
  ): Promise<ContentQualityResult> {
    this.logger.log(
      `${this.constructorName} scoring ${contentType} content: ${contentId}`,
    );

    switch (contentType) {
      case 'audio':
      case 'voice':
      case 'music':
        throw new ServiceUnavailableException(
          'Audio quality has not been assessed: an audio-capable judge is required',
        );
      case 'image':
        return this.scoreImageContent(contentId, context, organizationId);
      case 'video':
        return this.scoreVideoContent(contentId, context, organizationId);
      case 'post':
        return this.scorePostContent(contentId, context, organizationId);
      default:
        return this.scoreGenericContent(
          contentId,
          contentType,
          context,
          organizationId,
        );
    }
  }

  /**
   * Score content and persist quality fields on the ingredient.
   * Designed for fire-and-forget usage — callers should NOT await in the generation path.
   */
  async scoreAndTag(
    ingredientId: string,
    contentType: 'image' | 'video' | 'audio',
    context?: Record<string, unknown>,
  ): Promise<QualityScoreResult> {
    this.logger.log(
      `${this.constructorName} scoreAndTag for ingredient=${ingredientId} type=${contentType}`,
    );

    const organizationId =
      typeof context?.organizationId === 'string'
        ? context.organizationId
        : undefined;
    let result: ContentQualityResult;
    try {
      const harnessContext = await this.resolveHarnessScoringContext({
        ...context,
        contentType,
      });
      result = await this.scoreContent(
        ingredientId,
        contentType,
        harnessContext,
        organizationId,
      );
    } catch (error: unknown) {
      await this.ingredientsService?.patch(ingredientId, {
        qualityFeedback: [
          'Quality assessment unavailable. Retry or review the content.',
        ],
        qualityScore: null,
        qualityStatus: QualityStatus.UNRATED,
      });
      throw error;
    }
    const status = ContentQualityScorerService.resolveStatus(result.score);

    // Persist quality fields on the ingredient
    if (this.ingredientsService) {
      await this.ingredientsService.patch(ingredientId, {
        qualityFeedback: result.feedback,
        qualityScore: result.score,
        qualityStatus: status,
      });
    }

    this.logger.log(
      `${this.constructorName} scored ingredient=${ingredientId}: score=${result.score} status=${status}`,
    );

    return {
      feedback: result.feedback,
      score: result.score,
      status,
    };
  }

  /**
   * Determine quality status from a numeric score.
   */
  static resolveStatus(score: number): QualityStatus {
    if (score >= 6) {
      return QualityStatus.GOOD;
    }
    return QualityStatus.NEEDS_REVIEW;
  }

  /**
   * Score image ingredient by analyzing its visual content.
   */
  private async scoreImageContent(
    contentId: string,
    context?: string,
    organizationId?: string,
  ): Promise<ContentQualityResult> {
    const imageUrl = await this.resolveIngredientUrl(contentId, organizationId);

    if (!imageUrl) {
      return this.buildErrorResult('image', 'Could not resolve image URL');
    }

    const prompt = context
      ? `${IMAGE_SCORING_PROMPT}\n\nAdditional context: ${context}`
      : IMAGE_SCORING_PROMPT;

    const llmResult = await this.callVisionModel(
      imageUrl,
      prompt,
      organizationId,
    );

    return this.buildResult(llmResult, 'image');
  }

  /**
   * Score a video from frames sampled across it (first, middle and last), with
   * the brand's approved palette, logo and video rules when it has them.
   */
  private async scoreVideoContent(
    contentId: string,
    context?: string,
    organizationId?: string,
  ): Promise<ContentQualityResult> {
    const video = await this.resolveVideo(contentId, organizationId);

    if (!video) {
      return this.buildErrorResult('video', 'Could not resolve video URL');
    }
    if (!this.videoFrameSampler) {
      return this.buildErrorResult('video', 'Video frame sampling unavailable');
    }

    let sample: Awaited<ReturnType<VideoFrameSamplerService['sample']>>;
    try {
      sample = await this.videoFrameSampler.sample(
        video.url,
        FIRST_MIDDLE_LAST_POSITIONS,
        video.durationSeconds,
      );
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName} video frame sampling failed: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
      return this.buildErrorResult('video', 'Video frame sampling failed');
    }

    try {
      const brand = await this.brandVideoContextService?.resolve(
        video.brandId,
        organizationId,
      );
      const prompt = buildVideoScoringPrompt({
        brandName: brand?.brandName,
        brandRules: brand?.rulesText || undefined,
        context,
        frames: sample.frames,
        hasLogoReference: Boolean(brand?.rulesText && brand.logoUrl),
      });
      const imageUrls = [
        ...sample.frames.map((frame) => frame.url),
        ...(brand?.rulesText && brand.logoUrl ? [brand.logoUrl] : []),
      ];

      const llmResult = await this.callVisionModel(
        imageUrls,
        prompt,
        organizationId,
      );

      return {
        ...this.buildResult(llmResult, 'video'),
        observation: {
          method: 'sampled-frames',
          frameSeconds: sample.frames.map((frame) => frame.seconds),
          unassessed: [
            'audio',
            'voice',
            'continuous-motion',
            'editing-rhythm',
            'lip-sync',
            'audience-effectiveness',
          ],
          isDecisionGrade: false,
        },
      };
    } finally {
      await sample.cleanup();
    }
  }

  /**
   * Score text-based post content.
   */
  private async scorePostContent(
    contentId: string,
    context?: string,
    organizationId?: string,
  ): Promise<ContentQualityResult> {
    const postText = await this.resolvePostText(contentId, organizationId);

    if (!postText) {
      return this.buildErrorResult('post', 'Could not resolve post content');
    }

    const prompt = context
      ? `${TEXT_SCORING_PROMPT}\n\nAdditional context: ${context}`
      : TEXT_SCORING_PROMPT;

    const llmResult = await this.callTextModel(
      `${prompt}\n\nPost content:\n${postText}`,
      organizationId,
    );

    return this.buildResult(llmResult, 'post');
  }

  /**
   * Score generic content type by treating it as text.
   */
  private async scoreGenericContent(
    contentId: string,
    contentType: string,
    context?: string,
    organizationId?: string,
  ): Promise<ContentQualityResult> {
    // Try to resolve as ingredient first, then as post
    const ingredientUrl = await this.resolveIngredientUrl(
      contentId,
      organizationId,
    );

    if (ingredientUrl) {
      const prompt = context
        ? `${IMAGE_SCORING_PROMPT}\n\nAdditional context: ${context}`
        : IMAGE_SCORING_PROMPT;
      const llmResult = await this.callVisionModel(
        ingredientUrl,
        prompt,
        organizationId,
      );
      return this.buildResult(llmResult, contentType);
    }

    const postText = await this.resolvePostText(contentId, organizationId);

    if (postText) {
      const prompt = context
        ? `${TEXT_SCORING_PROMPT}\n\nAdditional context: ${context}`
        : TEXT_SCORING_PROMPT;
      const llmResult = await this.callTextModel(
        `${prompt}\n\nContent:\n${postText}`,
        organizationId,
      );
      return this.buildResult(llmResult, contentType);
    }

    return this.buildErrorResult(contentType, 'Could not resolve content');
  }

  /**
   * Typed vision rubric over already-sampled frames (#4881). Unlike the
   * fire-and-forget scores above this never degrades to a neutral answer: a
   * gate needs to know the evaluation did not happen, so failure throws.
   */
  async scoreVisionFrames(input: {
    brandId?: string | null;
    context?: string;
    imageUrls: readonly string[];
    organizationId: string;
  }): Promise<ContentQualityVisionScoring> {
    const prompt = input.context
      ? `${VISION_RUBRIC_PROMPT}\n\nAdditional context: ${input.context}`
      : VISION_RUBRIC_PROMPT;
    return this.llmDispatcherService.completeStructured(
      {
        max_tokens: 1024,
        messages: [
          { content: prompt, role: 'system' },
          {
            content: input.imageUrls.map((url) => ({
              image_url: { url },
              type: 'image_url',
            })),
            role: 'user',
          },
        ],
        model: LLM_DEFAULTS.fastText,
        schema: contentQualityVisionScoringSchema,
        schemaName: CONTENT_QUALITY_VISION_SCORING_SCHEMA_NAME,
        temperature: 0,
      },
      input.organizationId,
      input.brandId ? { brandId: input.brandId } : undefined,
    );
  }

  // ─── LLM Calls ──────────────────────────────────────────────────────

  /**
   * Call vision-capable model with an image URL.
   */
  private async callVisionModel(
    imageUrl: string | readonly string[],
    prompt: string,
    organizationId?: string,
  ): Promise<ContentQualityScoring> {
    const imageUrls = typeof imageUrl === 'string' ? [imageUrl] : imageUrl;
    return this.score(
      LLM_DEFAULTS.fastText,
      'vision',
      [
        { content: prompt, role: 'system' },
        {
          content: [
            { text: 'Analyze this content.', type: 'text' },
            ...imageUrls.map((url) => ({
              image_url: { url },
              type: 'image_url' as const,
            })),
          ],
          role: 'user',
        },
      ],
      organizationId,
    );
  }

  /**
   * Call text model for post/article scoring.
   */
  private async callTextModel(
    prompt: string,
    organizationId?: string,
  ): Promise<ContentQualityScoring> {
    return this.score(
      this.defaultModel,
      'text',
      [{ content: prompt, role: 'user' }],
      organizationId,
    );
  }

  /**
   * One schema-enforced scoring call.
   *
   * An unavailable judge leaves the content unrated; it never creates a score.
   */
  private async score(
    model: string,
    label: string,
    messages: OpenRouterMessage[],
    organizationId?: string,
  ): Promise<ContentQualityScoring> {
    try {
      return await this.llmDispatcherService.completeStructured(
        {
          max_tokens: 1024,
          messages,
          model,
          schema: contentQualityScoringSchema,
          schemaName: CONTENT_QUALITY_SCORING_SCHEMA_NAME,
          temperature: 0.3,
        },
        organizationId,
      );
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      this.logger.error(
        `${this.constructorName} ${label} model call failed: ${errorMessage}`,
      );
      throw new ServiceUnavailableException(
        'Content quality assessment unavailable',
      );
    }
  }

  // ─── Data Resolution ────────────────────────────────────────────────

  private async resolveIngredientUrl(
    contentId: string,
    organizationId?: string,
  ): Promise<string | undefined> {
    if (!this.ingredientsService) {
      return undefined;
    }

    try {
      const query: Record<string, unknown> = {
        id: contentId,
        isDeleted: false,
      };
      if (organizationId) {
        query.organizationId = organizationId;
      }
      const ingredient = await this.ingredientsService.findOne(query);
      return readIngredientMediaUrl(ingredient);
    } catch {
      return undefined;
    }
  }

  private async resolveVideo(
    contentId: string,
    organizationId?: string,
  ): Promise<
    { brandId?: string; durationSeconds?: number; url: string } | undefined
  > {
    if (!this.ingredientsService) {
      return undefined;
    }

    try {
      const query: Record<string, unknown> = {
        id: contentId,
        isDeleted: false,
      };
      if (organizationId) {
        query.organizationId = organizationId;
      }
      const ingredient = await this.ingredientsService.findOne(query, [
        { path: 'metadata' },
      ]);
      const url = readIngredientMediaUrl(ingredient);
      if (!url) {
        return undefined;
      }
      const duration = (ingredient?.metadata as { duration?: unknown } | null)
        ?.duration;
      return {
        brandId:
          typeof ingredient?.brandId === 'string'
            ? ingredient.brandId
            : undefined,
        durationSeconds:
          typeof duration === 'number' && duration > 0 ? duration : undefined,
        url,
      };
    } catch {
      return undefined;
    }
  }

  private async resolvePostText(
    contentId: string,
    organizationId?: string,
  ): Promise<string | undefined> {
    if (!this.postsService) {
      return undefined;
    }

    try {
      const query: Record<string, unknown> = {
        id: contentId,
        isDeleted: false,
      };
      if (organizationId) {
        query.organizationId = organizationId;
      }
      const post = await this.postsService.findOneSelect(query, {
        description: true,
        label: true,
      });
      return post?.description || post?.label || undefined;
    } catch {
      return undefined;
    }
  }

  // ─── Helpers ────────────────────────────────────────────────────────

  /**
   * Map a numeric score to a category label.
   */
  static mapCategory(
    score: number,
  ): 'excellent' | 'good' | 'needs_work' | 'poor' {
    if (score >= 8) {
      return 'excellent';
    }
    if (score >= 6) {
      return 'good';
    }
    if (score >= 4) {
      return 'needs_work';
    }
    return 'poor';
  }

  private buildResult(
    llmResult: ContentQualityScoring,
    contentType: string,
  ): ContentQualityResult {
    return {
      category: ContentQualityScorerService.mapCategory(llmResult.score),
      contentType,
      feedback: llmResult.feedback,
      score: llmResult.score,
      suggestions: llmResult.suggestions,
    };
  }

  private buildErrorResult(contentType: string, error: string): never {
    throw new ServiceUnavailableException(
      `${contentType} quality assessment unavailable: ${error}`,
    );
  }
}
