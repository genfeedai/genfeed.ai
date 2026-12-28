import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  type GenerationBillingRequest,
  GenerationBillingService,
} from '@api/collections/credits/services/generation-billing.service';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { PromptEntity } from '@api/collections/prompts/entities/prompt.entity';
import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import { CreateVideoDto } from '@api/collections/videos/dto/create-video.dto';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { Credits } from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import {
  ModelsGuard,
  ValidateModel,
} from '@api/helpers/guards/models/models.guard';
import type { RequestWithSelectedModel } from '@api/helpers/guards/models/request-with-selected-model.interface';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { resolveIngredientProcessingUrl } from '@api/services/media-urls/processing-media-url.util';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import {
  ActivityEntityModel,
  ActivityKey,
  ActivitySource,
  ApiKeyScope,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
  ModelCategory,
  PromptCategory,
  PromptStatus,
  TransformationCategory,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { IngredientSerializer } from '@genfeedai/serializers';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { getUserRoomName } from '@libs/websockets/room-name.util';
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';

@AutoSwagger()
@Controller('videos')
@OrganizationModule('playground')
export class VideosReframeController {
  private readonly constructorName = String(this.constructor.name);

  constructor(
    private readonly generationKinds: GenerationKindAccessService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly configService: ConfigService,
    private readonly failedGenerationService: FailedGenerationService,
    private readonly loggerService: LoggerService,
    private readonly metadataService: MetadataService,
    private readonly promptsService: PromptsService,
    private readonly promptBuilderService: PromptBuilderService,
    private readonly replicateService: ReplicateService,
    private readonly sharedService: SharedService,
    private readonly videosService: VideosService,
    private readonly websocketService: NotificationsPublisherService,
    private readonly generationBilling: GenerationBillingService,
    private readonly authorizedMediaUrls: AuthorizedMediaUrlService,
  ) {}

  private processingMediaUrl(
    organizationId: string,
    ingredientId: string,
    category: string,
  ): Promise<string> {
    return resolveIngredientProcessingUrl(
      {
        authorizedMediaUrls: this.authorizedMediaUrls,
        configService: this.configService,
      },
      organizationId,
      ingredientId,
      category,
    );
  }

  @Post(':videoId/reframe')
  @UseGuards(CreditsGuard, ModelsGuard)
  // CreditsGuard prices via modelKey; CreditsInterceptor deducts on success only.
  // Manual deduct was removed to match lip-sync and avoid double-charging.
  @Credits({
    description: 'Video reframe',
    settlement: 'completion',
    // #5294 no allowByokBypass: dispatch calls
    // replicateService.generateTextToVideo with no key override, so credits
    // charge normally by default.
    modelKey: MODEL_KEYS.REPLICATE_LUMA_REFRAME_VIDEO,
    source: ActivitySource.VIDEO_REFRAME,
  })
  @UseInterceptors(CreditsInterceptor)
  @ValidateModel({ category: ModelCategory.VIDEO_EDIT })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @RequiredScopes(ApiKeyScope.VIDEOS_CREATE)
  async reframeVideo(
    @Req() request: RequestWithSelectedModel,
    @Param('videoId') videoId: string,
    @CurrentUser() user: User,
    @Body() createVideoDto: CreateVideoDto,
  ): Promise<JsonApiSingleResponse> {
    let url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    await this.generationKinds.assertGenerationKindAllowed(
      user.organizationId,
      'video',
    );

    const parent = await this.videosService.findOne(
      {
        id: videoId,
        organizationId: user.organizationId,
        isDeleted: false,
        category: IngredientCategory.VIDEO,
        userId: user.userId ?? user.id,
        ...brandRestrictionWhere(user),
      },
      [PopulatePatterns.metadataFull],
    );

    if (!parent) {
      throw new HttpException(
        {
          detail: 'Parent video not found',
          title: 'Invalid parent ingredient',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    const parentMetadata = parent.metadata as unknown as MetadataEntity;
    const format = createVideoDto.format || 'landscape';
    const { targetHeight, targetWidth } = this.resolveTargetDimensions(
      format,
      createVideoDto.width,
      createVideoDto.height,
    );

    const promptText =
      createVideoDto.text || `Reframe video to ${format} format`;

    const promptData = await this.promptsService.create(
      new PromptEntity({
        brandId: parent.brandId ?? user.brandId,
        category: PromptCategory.MODELS_PROMPT_VIDEO,
        model: MODEL_KEYS.REPLICATE_LUMA_REFRAME_VIDEO,
        organizationId: user.organizationId,
        original:
          typeof promptText === 'string'
            ? promptText
            : String(promptText ?? ''),
        status: PromptStatus.PROCESSING,
        userId: user.userId ?? user.id,
      }),
    );

    const { metadataData, ingredientData } =
      await this.sharedService.createMediaDocuments(user, {
        origin: IngredientOrigin.GENERATED,
        brandId: parent.brandId ?? user.brandId,
        category: IngredientCategory.VIDEO,
        duration: parentMetadata.duration,
        extension: MetadataExtension.MP4,
        generationPrompt: promptData.original,
        generationSeed: createVideoDto.seed,
        height: targetHeight,
        model: MODEL_KEYS.REPLICATE_LUMA_REFRAME_VIDEO,
        negativePrompt: createVideoDto.negativePrompt,
        organizationId: parent.organizationId ?? user.organizationId,
        parentId: parent.id,
        promptId: promptData.id,
        scope: createVideoDto.scope,
        sourceIds: createVideoDto.references,
        status: IngredientStatus.PROCESSING,
        tagIds: createVideoDto.tags,
        transformations: [TransformationCategory.REFRAMED],
        width: targetWidth,
      });

    await this.videosService.patch(ingredientData.id, {
      promptId: promptData.id,
    });

    const websocketUrl = WebSocketPaths.video(ingredientData.id);

    // Create activity for video reframe start
    const activity = await this.activityRecorder.record({
      brandId: parent.brandId ?? user.brandId,
      entityId: ingredientData.id,
      entityModel: ActivityEntityModel.INGREDIENT,
      key: ActivityKey.VIDEO_REFRAME_PROCESSING,
      organizationId: user.organizationId,
      source: ActivitySource.VIDEO_REFRAME,
      userId: user.userId ?? user.id,
      value: JSON.stringify({
        ingredientId: ingredientData.id.toString(),
        model: MODEL_KEYS.REPLICATE_LUMA_REFRAME_VIDEO,
        sourceId: parent.id.toString(),
        type: 'transformation',
      }),
    });

    // Emit background-task-update WebSocket event for activities dropdown
    await this.websocketService.publishBackgroundTaskUpdate({
      activityId: activity.id.toString(),
      label: 'Video Reframe',
      progress: 0,
      room: getUserRoomName(user.id),
      status: 'processing',
      taskId: ingredientData.id.toString(),
      userId: user.id,
    });

    url = 'ReplicateService reframeVideo';
    await this.dispatchReframe({
      createVideoDto,
      ingredientData,
      metadataId: metadataData.id,
      parentId: String(parent.id),
      promptData,
      request,
      targetHeight,
      targetWidth,
      url,
      user,
      websocketUrl,
    });

    return serializeSingle(request, IngredientSerializer, ingredientData);
  }

  private resolveTargetDimensions(
    format: string,
    requestedWidth?: number,
    requestedHeight?: number,
  ): { targetHeight: number; targetWidth: number } {
    const defaults =
      format === 'square'
        ? { height: 1080, width: 1080 }
        : format === 'portrait'
          ? { height: 1920, width: 1080 }
          : { height: 1080, width: 1920 };
    const requested =
      requestedWidth && requestedHeight
        ? { height: requestedHeight, width: requestedWidth }
        : defaults;
    return {
      targetHeight: Math.min(requested.height, defaults.height),
      targetWidth: Math.min(requested.width, defaults.width),
    };
  }

  private async dispatchReframe(params: {
    createVideoDto: CreateVideoDto;
    ingredientData: IngredientDocument;
    metadataId: string;
    parentId: string;
    promptData: Awaited<ReturnType<PromptsService['create']>>;
    request: RequestWithSelectedModel;
    targetHeight: number;
    targetWidth: number;
    url: string;
    user: User;
    websocketUrl: string;
  }): Promise<void> {
    const {
      createVideoDto,
      ingredientData,
      metadataId,
      parentId,
      promptData,
      request,
      targetHeight,
      targetWidth,
      url,
      user,
      websocketUrl,
    } = params;
    let acceptedExternalId: string | undefined;
    try {
      const { input: promptParams } =
        await this.promptBuilderService.buildPrompt(
          MODEL_KEYS.REPLICATE_LUMA_REFRAME_VIDEO,
          {
            brand: this.resolvePromptBrand(ingredientData.brand),
            camera: createVideoDto.camera,
            height: targetHeight,
            modelCategory:
              (request.selectedModel?.category as ModelCategory) ||
              ModelCategory.VIDEO_EDIT,
            mood: createVideoDto.mood,
            prompt: promptData.original,
            references: [
              await this.processingMediaUrl(
                user.organizationId,
                parentId,
                'videos',
              ),
            ],
            scene: createVideoDto.scene,
            style: createVideoDto.style,
            tags: createVideoDto.tags?.map((tag) => tag.toString()),
            width: targetWidth,
          },
        );
      const billingRequest = request as unknown as GenerationBillingRequest;
      const credits = billingRequest.creditsConfig?.amount;
      if (credits !== undefined)
        await this.generationBilling.bindOutput(billingRequest, {
          credits,
          ingredientId: String(ingredientData.id),
        });
      const generationId = await this.replicateService.generateTextToVideo(
        MODEL_KEYS.REPLICATE_LUMA_REFRAME_VIDEO,
        promptParams,
      );
      if (generationId) {
        acceptedExternalId = generationId;
        await this.metadataService.patch(
          metadataId,
          new MetadataEntity({
            externalId: generationId,
            promptId: promptData.id,
          }),
        );
        return;
      }
      await this.markReframeFailed(ingredientData.id, websocketUrl, user);
    } catch (error: unknown) {
      if (acceptedExternalId) {
        this.loggerService.error(
          'Accepted transformation metadata persistence failed',
          error,
        );
        try {
          await this.generationBilling.rememberAcceptedOutput({
            ingredientId: String(ingredientData.id),
            externalId: acceptedExternalId,
            organizationId: user.organizationId,
            userId: user.userId,
          });
        } catch (recoveryError: unknown) {
          this.loggerService.error(
            'Accepted transformation recovery failed; retain its funding',
            recoveryError,
            {
              ingredientId: String(ingredientData.id),
              externalId: acceptedExternalId,
            },
          );
        }
        return;
      }
      this.loggerService.error(`${url} failed`, error);
      await this.generationBilling.releaseOutput(
        String(ingredientData.id),
        user.organizationId,
      );
      await this.markReframeFailed(ingredientData.id, websocketUrl, user);
    }
  }

  private resolvePromptBrand(
    brand: unknown,
  ): { description?: string; label: string } | undefined {
    if (
      typeof brand !== 'object' ||
      brand === null ||
      Array.isArray(brand) ||
      typeof (brand as { label?: unknown }).label !== 'string'
    ) {
      return undefined;
    }
    const candidate = brand as { description?: unknown; label: string };
    return {
      description:
        typeof candidate.description === 'string'
          ? candidate.description
          : undefined,
      label: candidate.label,
    };
  }

  private async markReframeFailed(
    ingredientId: string,
    websocketUrl: string,
    user: User,
  ): Promise<void> {
    await this.failedGenerationService.handleFailedVideoGeneration(
      this.videosService,
      ingredientId,
      user.organizationId,
      websocketUrl,
      user.id,
      getUserRoomName(user.id),
      {
        key: ActivityKey.VIDEO_REFRAME_FAILED,
        organizationId: user.organizationId,
        source: ActivitySource.VIDEO_REFRAME,
        userId: user.userId ?? user.id,
        value: JSON.stringify({ ingredientId }),
      },
    );
  }
}
