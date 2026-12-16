import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import type {
  FundedVideoTranslation,
  TranslatedVideo,
  VideoTranslationSource,
} from '@api/collections/videos/services/video-translation.types';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { returnNotFound } from '@api/helpers/utils/response/response.util';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { VideoGenerationPollSchedulerService } from '@api/queues/video-provider-poll/video-generation-poll-scheduler.service';
import { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import { HeyGenVideoToolsService } from '@api/services/integrations/heygen/services/heygen-video-tools.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { resolveIngredientProcessingUrl } from '@api/services/media-urls/processing-media-url.util';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  IngredientCategory,
  IngredientOrigin,
  IngredientRelationKind,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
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
    private readonly authorizedMediaUrls: AuthorizedMediaUrlService,
    private readonly billing: AvatarVideoBillingService,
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
    languages: readonly ContentLanguage[],
  ): Promise<TranslatedVideo[]> {
    const video = await this.findSourceVideo(user.organizationId, videoId);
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
      'videos',
    );
    const source: VideoTranslationSource = {
      apiKey: connection.apiKey,
      isByok: connection.binding.kind === 'byok',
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
            organizationId: user.organizationId,
            useCustomerKey: source.isByok,
            userId: user.userId ?? user.id,
            videoId,
            videoUrl,
          })),
          language,
        });
      }

      const started: TranslatedVideo[] = [];
      let firstError: unknown;
      for (const translation of funded) {
        try {
          started.push(await this.startTranslation(user, source, translation));
        } catch (error: unknown) {
          firstError ??= error;
          this.loggerService.error('Video translation did not start', error, {
            language: translation.language,
            videoId,
          });
        }
      }
      if (started.length === 0) throw firstError;
      return started;
    } finally {
      for (const { request } of funded) await this.billing.releasePool(request);
    }
  }

  private async findSourceVideo(
    organizationId: string,
    videoId: string,
  ): Promise<IngredientDocument> {
    const video = await this.videosService.findOne({
      category: IngredientCategory.VIDEO,
      id: videoId,
      isDeleted: false,
      organizationId,
    });
    if (!video) return returnNotFound(this.constructorName, videoId);
    if (
      video.status !== IngredientStatus.GENERATED &&
      video.status !== IngredientStatus.VALIDATED
    ) {
      throw new BadRequestException('Only completed videos can be translated');
    }
    return video;
  }

  private async startTranslation(
    user: User,
    source: VideoTranslationSource,
    { funding, language, request }: FundedVideoTranslation,
  ): Promise<TranslatedVideo> {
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
        relationKind: IngredientRelationKind.TRANSFORMATION,
        sourceIds: [source.videoId],
        status: IngredientStatus.PROCESSING,
      });
    const ingredientId = String(ingredientData.id);

    let externalId: string;
    let isSubmissionStarted = false;
    try {
      await this.billing.bindRender(request, funding, ingredientId);
      isSubmissionStarted = true;
      externalId = await this.heygenVideoTools.submitVideoTranslation({
        apiKey: source.apiKey,
        language,
        videoUrl: source.videoUrl,
      });
    } catch (error: unknown) {
      // A timeout or a dropped connection may still have started a paid job.
      // Its output stays processing and keeps its hold for the recovery sweep,
      // and counts as started so nobody retries it and pays twice.
      if (isSubmissionStarted && !(error instanceof HttpException)) {
        this.loggerService.error(
          'Video translation submission is unconfirmed; retain its funding',
          error,
          { ingredientId, language },
        );
        return ingredientData;
      }
      await this.failTranslation(user, ingredientId, isSubmissionStarted);
      throw error;
    }

    await this.followAcceptedJob({
      externalId,
      ingredientId,
      isByok: source.isByok,
      metadataId: metadataData.id,
      user,
    });
    return ingredientData;
  }

  /** From here HeyGen has the job, so nothing may fail the output or refund it. */
  private async followAcceptedJob(params: {
    externalId: string;
    ingredientId: string;
    isByok: boolean;
    metadataId: string;
    user: User;
  }): Promise<void> {
    const { externalId, ingredientId, isByok, metadataId, user } = params;
    try {
      await this.metadataService.patch(
        metadataId,
        new MetadataEntity({ externalId, externalProvider: 'heygen' }),
      );
    } catch (error: unknown) {
      this.loggerService.error(
        'Accepted video translation metadata persistence failed',
        error,
        { ingredientId },
      );
      await this.billing.rememberAcceptedOutput({
        externalId,
        ingredientId,
        organizationId: user.organizationId,
        userId: user.userId ?? user.id,
      });
    }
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
