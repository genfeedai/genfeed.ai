import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import type {
  FundedVideoTranslation,
  TranslatedVideo,
  VideoTranslationRequest,
  VideoTranslationResult,
  VideoTranslationSource,
} from '@api/collections/videos/services/video-translation.types';
import { VideosService } from '@api/collections/videos/services/videos.service';
import {
  SOURCE_VIDEO_CATEGORIES,
  sourceVideoStorageType,
} from '@api/collections/videos/utils/source-video-category.util';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { runIdempotent } from '@api/helpers/utils/idempotency/idempotency.util';
import { returnNotFound } from '@api/helpers/utils/response/response.util';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { VideoGenerationPollSchedulerService } from '@api/queues/video-provider-poll/video-generation-poll-scheduler.service';
import { CacheService } from '@api/services/cache/cache.service';
import { encodeHeyGenTranslationRequestRef } from '@api/services/integrations/heygen/helpers/heygen-video-translation';
import { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import { HeyGenVideoToolsService } from '@api/services/integrations/heygen/services/heygen-video-tools.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { resolveIngredientProcessingUrl } from '@api/services/media-urls/processing-media-url.util';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  INGREDIENT_READY_STATUSES,
  IngredientCategory,
  IngredientOrigin,
  IngredientRelationKind,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { getUserRoomName } from '@libs/websockets/room-name.util';
import { BadRequestException, HttpException, Injectable } from '@nestjs/common';

/**
 * Dubs a stored video into other languages through HeyGen. Every language is
 * its own child video with its own hold and its own provider job, so one
 * refused language neither blocks nor bills the others. The HTTP route and the
 * agent and MCP gateway both call it.
 */
@Traced()
@Injectable()
export class VideoTranslationService {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly generationKinds: GenerationKindAccessService,
    private readonly authorizedMediaUrls: AuthorizedMediaUrlService,
    private readonly billing: AvatarVideoBillingService,
    private readonly cacheService: CacheService,
    private readonly configService: ConfigService,
    private readonly failedGenerationService: FailedGenerationService,
    private readonly heygenService: HeyGenService,
    private readonly heygenVideoTools: HeyGenVideoToolsService,
    private readonly loggerService: LoggerService,
    private readonly metadataService: MetadataService,
    private readonly pollScheduler: VideoGenerationPollSchedulerService,
    private readonly sharedService: SharedService,
    private readonly videosService: VideosService,
    private readonly websocketService: NotificationsPublisherService,
  ) {}

  /**
   * Returns the videos that started, which can be fewer than the languages
   * asked for. Throws the first refusal when none did.
   */
  async translateVideo(
    user: User,
    videoId: string,
    translation: VideoTranslationRequest,
  ): Promise<VideoTranslationResult> {
    const video = await this.findSourceVideo(user, videoId);
    const { idempotencyKey, languages } = translation;
    const start = () => this.startLanguages(user, videoId, video, translation);
    if (!idempotencyKey) return start();
    return runIdempotent(
      this.cacheService,
      [
        'video-translation',
        user.organizationId,
        user.userId ?? user.id,
        videoId,
        [...languages].sort().join(','),
        idempotencyKey,
      ].join(':'),
      start,
    );
  }

  private async startLanguages(
    user: User,
    videoId: string,
    video: IngredientDocument,
    {
      languages,
      maximumCredits,
      relationKind = IngredientRelationKind.TRANSFORMATION,
    }: VideoTranslationRequest,
  ): Promise<VideoTranslationResult> {
    await this.generationKinds.assertGenerationKindAllowed(
      user.organizationId,
      'video',
    );
    const connection = await this.heygenService.resolveOrganizationConnection(
      user.organizationId,
    );
    const videoUrl = await resolveIngredientProcessingUrl(
      {
        authorizedMediaUrls: this.authorizedMediaUrls,
        configService: this.configService,
      },
      user.organizationId,
      videoId,
      sourceVideoStorageType(video.category),
    );
    const source: VideoTranslationSource = {
      apiKey: connection.apiKey,
      isByok: connection.binding.kind === 'byok',
      relationKind,
      video,
      videoId,
      videoUrl,
    };

    const funded: FundedVideoTranslation[] = [];
    try {
      // Every language is funded before any job starts, so a balance that
      // covers only some of them is refused as a whole.
      for (const language of languages) {
        funded.push({
          ...(await this.billing.fundVideoTranslation({
            brandId: video.brandId ?? user.brandId,
            maximumCredits,
            organizationId: user.organizationId,
            useCustomerKey: source.isByok,
            userId: user.userId ?? user.id,
            videoId,
            videoUrl,
          })),
          language,
        });
      }

      const result: VideoTranslationResult = { unconfirmedIds: [], videos: [] };
      let firstError: unknown;
      for (const translation of funded) {
        try {
          const { isConfirmed, video: started } = await this.startTranslation(
            user,
            source,
            translation,
          );
          result.videos.push(started);
          if (!isConfirmed) result.unconfirmedIds.push(String(started.id));
        } catch (error: unknown) {
          firstError ??= error;
          this.loggerService.error('Video translation did not start', error, {
            language: translation.language,
            videoId,
          });
        }
      }
      if (result.videos.length === 0) throw firstError;
      return result;
    } finally {
      for (const { request } of funded) await this.billing.releasePool(request);
    }
  }

  private async findSourceVideo(
    user: User,
    videoId: string,
  ): Promise<IngredientDocument> {
    const video = await this.videosService.findOne({
      category: { in: [...SOURCE_VIDEO_CATEGORIES] },
      id: videoId,
      isDeleted: false,
      organizationId: user.organizationId,
      ...brandRestrictionWhere(user),
    });
    if (!video) return returnNotFound(this.constructorName, videoId);
    if (!INGREDIENT_READY_STATUSES.some((status) => status === video.status)) {
      throw new BadRequestException('Only completed videos can be translated');
    }
    return video;
  }

  private async startTranslation(
    user: User,
    source: VideoTranslationSource,
    { funding, language, request }: FundedVideoTranslation,
  ): Promise<{ isConfirmed: boolean; video: TranslatedVideo }> {
    const { ingredientData, metadataData } =
      await this.sharedService.createMediaDocuments(user, {
        brandId: source.video.brandId ?? user.brandId,
        category: IngredientCategory.VIDEO,
        extension: MetadataExtension.MP4,
        language,
        model: MODEL_KEYS.HEYGEN_VIDEO_TRANSLATION,
        organizationId: user.organizationId,
        origin: IngredientOrigin.GENERATED,
        parentId: source.videoId,
        providerData: {
          actionVerb: 'translate',
          dispatchMode: 'native',
          language,
          model: MODEL_KEYS.HEYGEN_VIDEO_TRANSLATION,
        },
        relationKind: source.relationKind,
        sourceIds: [source.videoId],
        status: IngredientStatus.PROCESSING,
      });
    const ingredientId = String(ingredientData.id);

    // Saved before the request goes out, so a job whose answer is lost, or
    // whose own id cannot be saved, can still be found and followed.
    let externalId = encodeHeyGenTranslationRequestRef(ingredientId);
    let isConfirmed = true;
    let isSubmissionStarted = false;
    try {
      await this.billing.bindRender(request, funding, ingredientId);
      await this.saveExternalId(metadataData.id, externalId);
      isSubmissionStarted = true;
      const translationRef = await this.heygenVideoTools.submitVideoTranslation(
        {
          apiKey: source.apiKey,
          language,
          requestId: ingredientId,
          videoUrl: source.videoUrl,
        },
      );
      externalId = await this.replaceExternalId(
        metadataData.id,
        externalId,
        translationRef,
      );
    } catch (error: unknown) {
      // A timeout or a dropped connection may still have started a paid job.
      // Its output stays processing, keeps its hold and is looked up by its
      // request, and counts as started so nobody retries it and pays twice.
      if (!isSubmissionStarted || error instanceof HttpException) {
        await this.failTranslation(user, ingredientId, isSubmissionStarted);
        throw error;
      }
      isConfirmed = false;
      this.loggerService.error(
        'Video translation submission is unconfirmed; retain its funding',
        error,
        { ingredientId, language },
      );
    }

    await this.followJob({
      externalId,
      ingredientId,
      isByok: source.isByok,
      user,
    });
    return { isConfirmed, video: ingredientData };
  }

  private async saveExternalId(
    metadataId: string,
    externalId: string,
  ): Promise<void> {
    await this.metadataService.patch(
      metadataId,
      new MetadataEntity({ externalId, externalProvider: 'heygen' }),
    );
  }

  /** Returns the id that is stored, which the poll must use as well. */
  private async replaceExternalId(
    metadataId: string,
    current: string,
    next: string,
  ): Promise<string> {
    try {
      await this.saveExternalId(metadataId, next);
      return next;
    } catch (error: unknown) {
      this.loggerService.error(
        'Accepted video translation metadata persistence failed',
        error,
        { metadataId },
      );
      return current;
    }
  }

  /** From here HeyGen may have the job, so nothing may fail or refund it. */
  private async followJob(params: {
    externalId: string;
    ingredientId: string;
    isByok: boolean;
    user: User;
  }): Promise<void> {
    const { externalId, ingredientId, isByok, user } = params;
    await this.pollScheduler.schedule(
      { completion: 'polling', externalId, provider: 'heygen' },
      { ingredientId, isByok, organizationId: user.organizationId },
    );
    try {
      await this.websocketService.publishVideoProgress(
        WebSocketPaths.video(ingredientId),
        0,
        user.id,
        getUserRoomName(user.id),
      );
    } catch (error: unknown) {
      this.loggerService.warn('Video translation progress was not published', {
        errorType: error instanceof Error ? error.name : 'Unknown',
        ingredientId,
      });
    }
  }

  private async failTranslation(
    user: User,
    ingredientId: string,
    isRejectedByProvider: boolean,
  ): Promise<void> {
    try {
      if (isRejectedByProvider)
        await this.billing.recordSubmissionRejection(
          ingredientId,
          user.organizationId,
        );
      await this.failedGenerationService.handleFailedVideoGeneration(
        this.videosService,
        ingredientId,
        user.organizationId,
        WebSocketPaths.video(ingredientId),
        user.id,
        getUserRoomName(user.id),
      );
    } catch (error: unknown) {
      // The caller gets the refusal itself, not this bookkeeping failure.
      this.loggerService.error(
        'Refused video translation could not be marked failed',
        error,
        { ingredientId },
      );
    } finally {
      await this.billing.releaseGenerationHold(
        ingredientId,
        user.organizationId,
      );
    }
  }
}
