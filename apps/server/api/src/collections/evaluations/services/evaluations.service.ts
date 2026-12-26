import { ArticlesService } from '@api/collections/articles/services/articles.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { CompareEvaluationsDto } from '@api/collections/evaluations/dto/compare-evaluations.dto';
import { EvaluateExternalDto } from '@api/collections/evaluations/dto/evaluate-external.dto';
import { EvaluationFiltersDto } from '@api/collections/evaluations/dto/evaluation-filters.dto';
import { RecordEvaluationReviewDto } from '@api/collections/evaluations/dto/record-evaluation-review.dto';
import type { EvaluationDocument } from '@api/collections/evaluations/schemas/evaluation.schema';
import {
  type EvaluationIdFilter,
  readEvaluationIdsInBrandLimit,
  readEvaluationPageInBrandLimit,
} from '@api/collections/evaluations/services/evaluation-brand-limit.query';
import {
  holdEvaluationCredits,
  refundEvaluationCredits,
  settleEvaluationCredits,
} from '@api/collections/evaluations/services/evaluation-credits';
import {
  buildArticleJudgeContext,
  buildImageJudgeContext,
  buildVideoJudgeContext,
  type EvaluationJudgeContext,
  loadPostThreadChildren,
  PREVIOUS_EVALUATION_ORDER_BY,
  selectArticleJudgeContent,
} from '@api/collections/evaluations/services/evaluation-judge-input';
import {
  type EvaluationAiResult,
  type EvaluationData,
  EvaluationResultProjection,
  type PostEvaluationContent,
  type PublicationMetrics,
} from '@api/collections/evaluations/services/evaluation-result.projection';
import { EvaluationsOperationsService } from '@api/collections/evaluations/services/evaluations-operations.service';
import { ImagesService } from '@api/collections/images/services/images.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { DEFAULT_TEXT_MODEL } from '@api/constants/default-text-model.constant';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  releaseTextCredits,
  type TextCreditHold,
} from '@api/helpers/utils/credits/text-credit-hold.util';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { scopedWhere } from '@api/index';
import type { TextByokDispatch } from '@api/services/byok/text-dispatch-byok.util';
import { TextGenerationCreditsService } from '@api/services/byok/text-generation-credits.service';
import { CacheService } from '@api/services/cache/cache.service';
import { BrandVideoContextService } from '@api/services/content-quality/brand-video-context.service';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  BaseService,
  type PopulateInput,
} from '@api/shared/services/base/base.service';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import {
  EvaluationType,
  IngredientCategory,
  Status,
} from '@genfeedai/contracts';
import type {
  IEvaluationComparisonResult,
  IEvaluationTrend,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { resolveIngredientMediaUrl } from '@libs/media/media-url.util';
import { getBrandLimit } from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Optional,
} from '@nestjs/common';

const evaluationResultProjection = new EvaluationResultProjection();

@Traced()
@Injectable()
export class EvaluationsService extends BaseService<EvaluationDocument> {
  private readonly constructorName = this.constructor.name;

  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
    private readonly evaluationsOperationsService: EvaluationsOperationsService,
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly websocketService: NotificationsPublisherService,
    private readonly textGenerationCreditsService: TextGenerationCreditsService,
    @Optional() private readonly imagesService?: ImagesService,
    @Optional() private readonly videosService?: VideosService,
    @Optional() private readonly articlesService?: ArticlesService,
    @Optional() private readonly postsService?: PostsService,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly mediaUrlService?: MediaUrlService,
    @Optional() private readonly evaluationReadCache?: CacheService,
    @Optional()
    private readonly brandVideoContextService?: BrandVideoContextService,
  ) {
    super(prisma, 'evaluation', logger);
  }

  private async invalidateEvaluationReadCaches(
    evaluation:
      | Pick<
          EvaluationDocument,
          'id' | 'organizationId' | 'contentType' | 'contentId'
        >
      | null
      | undefined,
  ): Promise<void> {
    if (!evaluation?.contentId || !this.evaluationReadCache) return;
    let tags: string[];
    switch (evaluation.contentType) {
      case IngredientCategory.IMAGE:
        tags = ['images', 'ingredients'];
        break;
      case IngredientCategory.VIDEO:
        tags = ['videos', 'ingredients'];
        break;
      case 'post':
        tags = ['posts'];
        break;
      case 'article':
        tags = ['articles'];
        break;
      default:
        return;
    }
    try {
      await this.evaluationReadCache.invalidateByTags(tags);
    } catch (error: unknown) {
      this.logger.error(
        'Failed to invalidate persisted evaluation content reads',
        {
          error,
          evaluationId: evaluation.id,
          contentId: evaluation.contentId,
          contentType: evaluation.contentType,
          organizationId: evaluation.organizationId,
        },
      );
    }
  }

  override async patch(
    id: string,
    updateDto: Parameters<BaseService<EvaluationDocument>['patch']>[1],
    populate: PopulateInput = [],
  ): Promise<EvaluationDocument> {
    const evaluation = await super.patch(id, updateDto, populate);
    await this.invalidateEvaluationReadCaches(evaluation);
    return evaluation;
  }

  /** A brand-limited caller gets no evaluation of another brand's content. */
  private async withinBrandLimit<T extends { id: string }>(
    evaluations: T[],
    filter: EvaluationIdFilter,
  ): Promise<T[]> {
    if (evaluations.length === 0 || !getBrandLimit()) return evaluations;
    const ids = await readEvaluationIdsInBrandLimit(this.prisma, filter);
    return evaluations.filter((evaluation) => ids.has(evaluation.id));
  }

  override async findOne(
    ...args: Parameters<BaseService<EvaluationDocument>['findOne']>
  ): Promise<EvaluationDocument | null> {
    const evaluation = await super.findOne(...args);
    if (!evaluation) return null;
    const [visible] = await this.withinBrandLimit([evaluation], {
      ids: [evaluation.id],
      organizationId: evaluation.organizationId,
    });
    return visible ?? null;
  }

  override async findAll(
    ...args: Parameters<BaseService<EvaluationDocument>['findAll']>
  ): Promise<AggregatePaginateResult<EvaluationDocument>> {
    const [input, options] = args;
    if (!getBrandLimit()) return super.findAll(...args);

    const { where } = input as { where: EvaluationIdFilter };
    const page = options.page ?? 1;
    const limit = options.limit ?? 20;
    const { ids, total } = await readEvaluationPageInBrandLimit(
      this.prisma,
      where,
      { limit, offset: (page - 1) * limit },
    );
    const { docs } = await super.findAll(
      { ...(input as object), where: { ...where, id: { in: ids } } },
      { ...options, page: 1 },
    );
    return {
      docs,
      hasNextPage: page * limit < total,
      hasPrevPage: page > 1,
      limit,
      nextPage: page * limit < total ? page + 1 : null,
      page,
      pagingCounter: (page - 1) * limit + 1,
      prevPage: page > 1 ? page - 1 : null,
      totalDocs: total,
      totalPages: Math.ceil(total / limit),
    };
  }

  private resolveMediaUrl(ingredient: {
    cdnUrl?: string | null;
    s3Key?: string | null;
    metadata?: { result?: string | null } | string | null;
  }): string | undefined {
    const resolvedUrl = resolveIngredientMediaUrl(
      ingredient,
      this.configService?.cdnUrl ?? 'https://cdn.genfeed.ai',
    );
    if (!resolvedUrl || !this.mediaUrlService) {
      return resolvedUrl;
    }
    return this.mediaUrlService.buildUrlFromAbsolute(resolvedUrl);
  }

  /**
   * Evaluation JSON stays under `data`; callers and serializers consume the
   * canonical Prisma shape instead of BaseService's Mongo-era JSON flattening.
   */
  protected override normalizeDocument(document: unknown): EvaluationDocument {
    return document as EvaluationDocument;
  }

  private async validateContentForEvaluation(
    contentType: IngredientCategory | 'article' | 'post',
    contentId: string,
    organizationId: string,
  ): Promise<void> {
    switch (contentType) {
      case IngredientCategory.VIDEO: {
        if (!this.videosService) throw new Error('VideosService not available');
        const video = await this.videosService.findOne(
          scopedWhere(organizationId, { id: contentId }),
          [{ path: 'metadata' }],
        );
        if (!video) throw new NotFoundException('Video', contentId);
        if (!this.resolveMediaUrl(video)) {
          throw new NotFoundException(`Video ${contentId} has no result URL`);
        }
        break;
      }
      case IngredientCategory.IMAGE: {
        if (!this.imagesService) throw new Error('ImagesService not available');
        const image = await this.imagesService.findOne(
          scopedWhere(organizationId, { id: contentId }),
          [{ path: 'metadata' }],
        );
        if (!image) throw new NotFoundException('Image', contentId);
        if (!this.resolveMediaUrl(image)) {
          throw new NotFoundException(`Image ${contentId} has no result URL`);
        }
        break;
      }
      case 'article': {
        if (!this.articlesService)
          throw new Error('ArticlesService not available');
        const article = await this.articlesService.findOne(
          scopedWhere(organizationId, { id: contentId }),
        );
        if (!article) throw new NotFoundException('Article', contentId);
        selectArticleJudgeContent(article, contentId);
        break;
      }
      case 'post': {
        if (!this.postsService) throw new Error('PostsService not available');
        const post = await this.postsService.findOneSelect(
          scopedWhere(organizationId, { id: contentId }),
          { description: true },
        );
        if (!post) throw new NotFoundException('Post', contentId);
        if (!post.description)
          throw new NotFoundException(`Post ${contentId} has no content`);
        break;
      }
      default:
        throw new Error(`Unsupported content type: ${contentType}`);
    }
  }

  async evaluateContent(
    contentType: IngredientCategory | 'article' | 'post',
    contentId: string,
    evaluationType: EvaluationType,
    organizationId: string,
    userId: string,
    brandId: string,
  ): Promise<EvaluationDocument> {
    this.logger.log(
      `Evaluating content: ${contentType} ${contentId}`,
      this.constructorName,
    );

    await this.validateContentForEvaluation(
      contentType,
      contentId,
      organizationId,
    );
    // The single BYOK decision (#5380): an org whose own key pays for the
    // evaluation model skips the credit floor and is never charged.
    const byok = await this.textGenerationCreditsService.resolveDispatch(
      organizationId,
      [DEFAULT_TEXT_MODEL],
    );
    // Without an org key the evaluation holds its minimum credits before the
    // judge model runs, so two concurrent evaluations cannot both start on a
    // balance that pays for one.
    const hold = byok
      ? undefined
      : await holdEvaluationCredits(
          this.creditsUtilsService,
          this.logger,
          organizationId,
          userId,
          brandId,
        );

    try {
      switch (contentType) {
        case IngredientCategory.VIDEO:
          return await this.evaluateVideo(
            contentId,
            evaluationType,
            organizationId,
            userId,
            brandId,
            byok,
            hold,
          );
        case IngredientCategory.IMAGE:
          return await this.evaluateImage(
            contentId,
            evaluationType,
            organizationId,
            userId,
            brandId,
            byok,
            hold,
          );
        case 'article':
          return await this.evaluateArticle(
            contentId,
            evaluationType,
            organizationId,
            userId,
            brandId,
            byok,
            hold,
          );
        case 'post':
          return await this.evaluatePost(
            contentId,
            evaluationType,
            organizationId,
            userId,
            brandId,
            byok,
            hold,
          );
        default:
          throw new Error(`Unsupported content type: ${contentType}`);
      }
    } catch (error: unknown) {
      await releaseTextCredits(this.creditsUtilsService, hold, organizationId);
      throw error;
    }
  }

  async evaluateVideo(
    videoId: string,
    evaluationType: EvaluationType,
    organizationId: string,
    userId: string,
    brandId: string,
    byok?: TextByokDispatch,
    hold?: TextCreditHold,
  ): Promise<EvaluationDocument> {
    this.logger.log(`Evaluating video: ${videoId}`, this.constructorName);

    if (!this.videosService) throw new Error('VideosService not available');

    const video = await this.videosService.findOne(
      scopedWhere(organizationId, { id: videoId }),
      [{ path: 'metadata' }, { path: 'prompt' }, { path: 'brand' }],
    );

    if (!video) throw new NotFoundException('Video', videoId);

    const videoUrl = this.resolveMediaUrl(video);
    if (!videoUrl)
      throw new NotFoundException(`Video ${videoId} has no result URL`);

    const prompt = video.prompt as { enhanced?: string; original?: string };
    const brand = video.brand as { name?: string; guidelines?: string };
    const storedDuration = (video.metadata as { duration?: unknown } | null)
      ?.duration;

    const videoBrandContext = await this.brandVideoContextService?.resolve(
      (video as { brandId?: string | null }).brandId ?? brandId,
      organizationId,
    );
    const context = buildVideoJudgeContext(prompt, brand, storedDuration, {
      brandName: videoBrandContext?.brandName,
      rulesText: videoBrandContext?.rulesText,
    });

    let billedCredits = 0;
    const aiResult = (await this.evaluationsOperationsService.evaluateVideo(
      videoUrl,
      context,
      organizationId,
      (amount) => {
        billedCredits += amount;
      },
      byok,
    )) as EvaluationAiResult;

    const evaluation = await this.prisma.evaluation.create({
      data: {
        organizationId,
        userId,
        contentType: IngredientCategory.VIDEO,
        contentId: videoId,
        data: evaluationResultProjection.buildStoredEvaluationData({
          analysis: aiResult.analysis,
          brandId,
          evaluationType,
          flags: aiResult.flags,
          overallScore: aiResult.overallScore,
          scores: aiResult.scores,
          status: Status.COMPLETED,
        }) as Prisma.InputJsonValue,
      },
    });

    await this.invalidateEvaluationReadCaches(evaluation);

    await settleEvaluationCredits(
      this.creditsUtilsService,
      organizationId,
      userId,
      billedCredits,
      `Content evaluation: ${IngredientCategory.VIDEO}`,
      brandId,
      hold,
    );

    return evaluation;
  }

  async evaluateImage(
    imageId: string,
    evaluationType: EvaluationType,
    organizationId: string,
    userId: string,
    brandId: string,
    byok?: TextByokDispatch,
    hold?: TextCreditHold,
  ): Promise<EvaluationDocument> {
    this.logger.log(`Evaluating image: ${imageId}`, this.constructorName);

    if (!this.imagesService) throw new Error('ImagesService not available');

    const image = await this.imagesService.findOne(
      scopedWhere(organizationId, { id: imageId }),
      [{ path: 'metadata' }, { path: 'prompt' }, { path: 'brand' }],
    );

    if (!image) throw new NotFoundException('Image', imageId);

    const imageUrl = this.resolveMediaUrl(image);
    if (!imageUrl)
      throw new NotFoundException(`Image ${imageId} has no result URL`);

    const prompt = image.prompt as { enhanced?: string; original?: string };
    const brand = image.brand as { name?: string; guidelines?: string };

    const context = buildImageJudgeContext(prompt, brand);

    let billedCredits = 0;
    const aiResult = (await this.evaluationsOperationsService.evaluateImage(
      imageUrl,
      context,
      organizationId,
      (amount) => {
        billedCredits += amount;
      },
      byok,
    )) as EvaluationAiResult;

    const evaluation = await this.prisma.evaluation.create({
      data: {
        organizationId,
        userId,
        contentType: IngredientCategory.IMAGE,
        contentId: imageId,
        data: evaluationResultProjection.buildStoredEvaluationData({
          analysis: aiResult.analysis,
          brandId,
          evaluationType,
          flags: aiResult.flags,
          overallScore: aiResult.overallScore,
          scores: aiResult.scores,
          status: Status.COMPLETED,
        }) as Prisma.InputJsonValue,
      },
    });

    await this.invalidateEvaluationReadCaches(evaluation);

    await settleEvaluationCredits(
      this.creditsUtilsService,
      organizationId,
      userId,
      billedCredits,
      `Content evaluation: ${IngredientCategory.IMAGE}`,
      brandId,
      hold,
    );

    return evaluation;
  }

  async evaluateArticle(
    articleId: string,
    evaluationType: EvaluationType,
    organizationId: string,
    userId: string,
    brandId: string,
    byok?: TextByokDispatch,
    hold?: TextCreditHold,
  ): Promise<EvaluationDocument> {
    this.logger.log(`Evaluating article: ${articleId}`, this.constructorName);

    if (!this.articlesService) throw new Error('ArticlesService not available');

    const article = await this.articlesService.findOne(
      scopedWhere(organizationId, { id: articleId }),
      [{ path: 'brand' }],
    );

    if (!article) throw new NotFoundException('Article', articleId);
    const articleContent = selectArticleJudgeContent(article, articleId);

    const brand = article.brand as { name?: string; guidelines?: string };
    const context = buildArticleJudgeContext(article, brand);

    let billedCredits = 0;
    const aiResult = (await this.evaluationsOperationsService.evaluateArticle(
      articleContent,
      context,
      organizationId,
      (amount) => {
        billedCredits += amount;
      },
      byok,
    )) as EvaluationAiResult;

    const evaluation = await this.prisma.evaluation.create({
      data: {
        organizationId,
        userId,
        contentType: 'article',
        contentId: articleId,
        data: evaluationResultProjection.buildStoredEvaluationData({
          analysis: aiResult.analysis,
          brandId,
          evaluationType,
          flags: aiResult.flags,
          overallScore: aiResult.overallScore,
          scores: aiResult.scores,
          status: Status.COMPLETED,
        }) as Prisma.InputJsonValue,
      },
    });

    await this.invalidateEvaluationReadCaches(evaluation);

    await settleEvaluationCredits(
      this.creditsUtilsService,
      organizationId,
      userId,
      billedCredits,
      'Content evaluation: article',
      brandId,
      hold,
    );

    return evaluation;
  }

  async evaluatePost(
    postId: string,
    evaluationType: EvaluationType,
    organizationId: string,
    userId: string,
    brandId: string,
    byok?: TextByokDispatch,
    hold?: TextCreditHold,
  ): Promise<EvaluationDocument> {
    this.logger.log(`Evaluating post: ${postId}`, this.constructorName);

    if (!this.postsService) throw new Error('PostsService not available');

    const post = await this.postsService.findOne(
      scopedWhere(organizationId, { id: postId }),
      [{ path: 'brand' }],
    );
    if (!post) throw new NotFoundException('Post', postId);
    if (!post.description)
      throw new NotFoundException(`Post ${postId} has no content`);

    const evaluation = await this.prisma.evaluation.create({
      data: {
        organizationId,
        userId,
        contentType: 'post',
        contentId: postId,
        data: evaluationResultProjection.buildStoredEvaluationData({
          brandId,
          evaluationType,
          status: Status.PROCESSING,
        }) as Prisma.InputJsonValue,
      },
    });

    await this.invalidateEvaluationReadCaches(evaluation);

    this.evaluatePostAsync(
      evaluation.id,
      post as unknown as PostEvaluationContent,
      organizationId,
      userId,
      byok,
      brandId,
      hold,
    ).catch((error) => {
      this.logger.error(
        `Async post evaluation failed: ${(error as Error).message}`,
        {
          error,
          evaluationId: evaluation.id,
          postId,
        },
      );
    });

    return evaluation;
  }

  private async evaluatePostAsync(
    evaluationId: string,
    post: PostEvaluationContent,
    organizationId: string,
    userId: string,
    byok?: TextByokDispatch,
    brandId?: string,
    hold?: TextCreditHold,
  ): Promise<void> {
    const postId = String(post.id);
    let billedCredits = 0;
    let creditsSettled = false;

    try {
      const postsService = this.postsService;
      const [children, previousEvaluation] = await Promise.all([
        loadPostThreadChildren(
          postsService
            ? {
                getChildren: (parentId) =>
                  postsService.getChildren(parentId, organizationId),
              }
            : undefined,
          postId,
        ),
        this.prisma.evaluation.findFirst({
          where: scopedWhere(organizationId, {
            contentId: postId,
            contentType: 'post',
          }),
          orderBy: PREVIOUS_EVALUATION_ORDER_BY,
        }),
      ]);
      const { context, threadContent } =
        evaluationResultProjection.buildPostEvaluationContext(
          post,
          children,
          previousEvaluation,
        );

      const aiResult = (await this.evaluationsOperationsService.evaluatePost(
        threadContent,
        context as EvaluationJudgeContext,
        organizationId,
        (amount) => {
          billedCredits += amount;
        },
        byok,
      )) as EvaluationAiResult;

      await settleEvaluationCredits(
        this.creditsUtilsService,
        organizationId,
        userId,
        billedCredits,
        'Content evaluation: post',
        brandId,
        hold,
      );
      creditsSettled = true;

      const existing = await this.prisma.evaluation.findFirst({
        where: scopedWhere(organizationId, { id: evaluationId }),
      });
      const existingData = (existing?.data as EvaluationData) ?? {};

      const updatedEvaluation = await this.prisma.evaluation.update({
        where: scopedWhere(organizationId, { id: evaluationId }),
        data: {
          data: evaluationResultProjection.buildStoredEvaluationData({
            ...existingData,
            analysis: aiResult.analysis,
            flags: aiResult.flags,
            overallScore: aiResult.overallScore,
            scores: aiResult.scores,
            status: Status.COMPLETED,
          }) as Prisma.InputJsonValue,
        },
      });

      await this.invalidateEvaluationReadCaches(updatedEvaluation);

      await this.websocketService.emit(
        WebSocketPaths.evaluation(evaluationId),
        { result: updatedEvaluation, status: Status.COMPLETED },
        { organizationId },
      );

      this.logger.log(
        `Post evaluation completed: ${evaluationId}`,
        this.constructorName,
      );
    } catch (error: unknown) {
      this.logger.error(`Post evaluation failed: ${evaluationId}`, error);

      // A hold the provider call never settled goes back first, so a failing
      // status write below cannot leave it behind.
      if (!creditsSettled) {
        await releaseTextCredits(
          this.creditsUtilsService,
          hold,
          organizationId,
        );
      }

      const existing = await this.prisma.evaluation.findFirst({
        where: scopedWhere(organizationId, { id: evaluationId }),
      });
      const existingData = (existing?.data as EvaluationData) ?? {};

      const failedEvaluation = await this.prisma.evaluation.update({
        where: scopedWhere(organizationId, { id: evaluationId }),
        data: {
          data: evaluationResultProjection.buildStoredEvaluationData({
            ...existingData,
            status: Status.FAILED,
          }) as Prisma.InputJsonValue,
        },
      });

      await this.invalidateEvaluationReadCaches(failedEvaluation);

      // Credits were settled before the evaluation ultimately failed (e.g. the
      // completion write threw after the AI charge). Return them so a failed
      // evaluation is never billed.
      if (creditsSettled) {
        await refundEvaluationCredits(
          this.creditsUtilsService,
          this.logger,
          organizationId,
          billedCredits,
          'Content evaluation failed: post',
          brandId,
        );
      }

      await this.websocketService.emit(
        WebSocketPaths.evaluation(evaluationId),
        {
          error: (error as Error)?.message ?? 'Evaluation failed',
          status: Status.FAILED,
        },
        { organizationId },
      );
    }
  }

  evaluateExternalUrl(
    dto: EvaluateExternalDto,
    _organizationId: string,
    _userId: string,
    _brandId: string,
  ): Promise<EvaluationDocument> {
    this.logger.log(
      `Evaluating external content: ${dto.url}`,
      this.constructorName,
    );
    throw new HttpException(
      {
        message: 'External content analysis not yet implemented',
        statusCode: 501,
      },
      HttpStatus.NOT_IMPLEMENTED,
    );
  }

  async recordReviewerFeedback(
    evaluationId: string,
    organizationId: string,
    userId: string,
    dto: RecordEvaluationReviewDto,
  ): Promise<EvaluationDocument> {
    const comment = dto.comment?.trim();
    const tags = evaluationResultProjection.buildReviewTags(dto.tags);

    if (dto.reviewerScore === undefined && !comment && !dto.decision && !tags) {
      throw new BadRequestException(
        'Review feedback must include a score, comment, decision, or tag.',
      );
    }

    const found = await this.prisma.evaluation.findFirst({
      where: scopedWhere(organizationId, { id: evaluationId }),
      select: { data: true, id: true },
    });
    const [evaluation] = await this.withinBrandLimit(found ? [found] : [], {
      ids: [evaluationId],
      organizationId,
    });

    if (!evaluation) {
      throw new NotFoundException(`Evaluation ${evaluationId} not found`);
    }

    const reviewedAt = new Date().toISOString();
    const existingData = (evaluation.data as EvaluationData | null) ?? {};

    const updated = await this.prisma.evaluation.update({
      where: scopedWhere(organizationId, { id: evaluationId }),
      data: {
        data: evaluationResultProjection.buildReviewData({
          comment,
          decision: dto.decision,
          existingData,
          reviewedAt,
          reviewerId: userId,
          reviewerScore: dto.reviewerScore,
          tags,
        }) as Prisma.InputJsonValue,
      },
    });

    await this.invalidateEvaluationReadCaches(updated);
    return updated;
  }

  async compareEvaluations(
    organizationId: string,
    dto: CompareEvaluationsDto,
  ): Promise<IEvaluationComparisonResult> {
    const evaluationIds = evaluationResultProjection.normalizeEvaluationIds(
      dto.evaluationIds,
    );

    if (evaluationIds.length < 2) {
      throw new BadRequestException(
        'At least two unique evaluation IDs are required for comparison.',
      );
    }

    const evaluations = await this.withinBrandLimit(
      await this.prisma.evaluation.findMany({
        where: scopedWhere(organizationId, { id: { in: evaluationIds } }),
        orderBy: { updatedAt: 'desc' },
        take: evaluationIds.length,
      }),
      { ids: evaluationIds, organizationId },
    );

    const foundIds = new Set(evaluations.map((evaluation) => evaluation.id));
    const missingIds = evaluationIds.filter(
      (evaluationId) => !foundIds.has(evaluationId),
    );

    if (missingIds.length > 0) {
      throw new NotFoundException(
        `Evaluation(s) not found: ${missingIds.join(', ')}`,
      );
    }

    if (!dto.includeIncomplete) {
      const incompleteIds =
        evaluationResultProjection.findIncompleteEvaluationIds(evaluations);

      if (incompleteIds.length > 0) {
        throw new BadRequestException(
          `Evaluation(s) must be completed before comparison: ${incompleteIds.join(', ')}`,
        );
      }
    }

    return evaluationResultProjection.buildComparisonResult(
      evaluationIds,
      evaluations,
      new Date().toISOString(),
    );
  }

  async syncPostPublicationPerformance(
    evaluationId: string,
    organizationId: string,
    publicationData: Record<string, unknown>,
  ): Promise<EvaluationDocument> {
    this.logger.log(
      `Syncing actual performance for evaluation: ${evaluationId}`,
      this.constructorName,
    );

    const evaluation = await this.prisma.evaluation.findFirst({
      where: scopedWhere(organizationId, { id: evaluationId }),
      select: { data: true },
    });

    if (!evaluation) {
      throw new NotFoundException('Evaluation', evaluationId);
    }

    const data = evaluation.data as EvaluationData | null;

    if (!data || data.status !== Status.COMPLETED) {
      throw new NotFoundException(
        `Evaluation ${evaluationId} is not completed (status: ${data?.status}). Cannot sync performance metrics for incomplete evaluations.`,
      );
    }

    const scores = data.scores as Record<string, Record<string, number>> | null;

    if (!scores) {
      throw new NotFoundException(`Evaluation ${evaluationId} has no scores.`);
    }
    if (!scores.engagement) {
      throw new NotFoundException(
        `Evaluation ${evaluationId} has no engagement scores.`,
      );
    }
    if (typeof scores.engagement.overall !== 'number') {
      throw new NotFoundException(
        `Evaluation ${evaluationId} has invalid engagement score.`,
      );
    }

    const metrics = publicationData as PublicationMetrics;

    const updated = await this.prisma.evaluation.update({
      where: scopedWhere(organizationId, { id: evaluationId }),
      data: {
        data: evaluationResultProjection.buildActualPerformanceData(
          data,
          metrics,
          new Date().toISOString(),
        ) as Prisma.InputJsonValue,
      },
    });

    await this.invalidateEvaluationReadCaches(updated);
    return updated;
  }

  async getEvaluationTrends(
    organizationId: string,
    filters: EvaluationFiltersDto,
  ): Promise<IEvaluationTrend[]> {
    this.logger.log('Getting evaluation trends', this.constructorName);

    const updatedFrom = filters.startDate
      ? new Date(filters.startDate)
      : undefined;
    const updatedTo = filters.endDate ? new Date(filters.endDate) : undefined;

    const evaluations = await this.withinBrandLimit(
      await this.prisma.evaluation.findMany({
        where: scopedWhere(organizationId, {
          ...(filters.contentType ? { contentType: filters.contentType } : {}),
          ...(updatedFrom || updatedTo
            ? { updatedAt: { gte: updatedFrom, lte: updatedTo } }
            : {}),
        }),
        select: { data: true, id: true, updatedAt: true },
        orderBy: { updatedAt: 'asc' },
      }),
      {
        contentType: filters.contentType,
        organizationId,
        updatedFrom,
        updatedTo,
      },
    );

    return evaluationResultProjection.buildEvaluationTrends(
      evaluations,
      filters,
    );
  }
}
