import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import type { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import { dispatchImageTransformation } from '@api/collections/images/services/image-transformation-dispatch.util';
import { ImagesService } from '@api/collections/images/services/images.service';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { PromptEntity } from '@api/collections/prompts/entities/prompt.entity';
import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import type { RequestWithSelectedModel } from '@api/helpers/guards/models/request-with-selected-model.interface';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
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
  IngredientCategory,
  IngredientOrigin,
  IngredientRelationKind,
  IngredientStatus,
  MetadataExtension,
  ModelCategory,
  PromptCategory,
  PromptStatus,
  TransformationCategory,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { getUserRoomName } from '@libs/websockets/room-name.util';
import {
  HttpException,
  HttpStatus,
  Injectable,
  Optional,
} from '@nestjs/common';

const LEGACY_CONTROLLER_NAME = 'ImagesTransformationsController';

@Traced()
@Injectable()
export class ImageReframeService {
  constructor(
    private readonly generationKinds: GenerationKindAccessService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly configService: ConfigService,
    private readonly failedGenerationService: FailedGenerationService,
    private readonly imagesService: ImagesService,
    private readonly loggerService: LoggerService,
    private readonly metadataService: MetadataService,
    private readonly promptsService: PromptsService,
    private readonly promptBuilderService: PromptBuilderService,
    private readonly replicateService: ReplicateService,
    private readonly sharedService: SharedService,
    private readonly websocketService: NotificationsPublisherService,
    private readonly generationBilling: GenerationBillingService,
    @Optional()
    private readonly authorizedMediaUrls?: AuthorizedMediaUrlService,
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

  async reframeImage(
    request: RequestWithSelectedModel,
    imageId: string,
    user: User,
    createImageDto: CreateImageDto,
  ): Promise<IngredientDocument> {
    let url = `${LEGACY_CONTROLLER_NAME} reframeImage`;
    this.loggerService.log(url, { body: createImageDto, params: { imageId } });
    await this.generationKinds.assertGenerationKindAllowed(
      user.organizationId,
      'image',
    );

    const parent = await this.imagesService.findOne(
      {
        id: imageId,
        organizationId: user.organizationId,
        isDeleted: false,
        category: IngredientCategory.IMAGE,
        userId: user.userId ?? user.id,
        ...brandRestrictionWhere(user),
      },
      [PopulatePatterns.metadataFull],
    );

    if (!parent) {
      throw new HttpException(
        {
          detail: 'Parent image not found',
          title: 'Invalid parent ingredient',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    const format = createImageDto.format || 'landscape';
    let targetWidth = createImageDto.width;
    let targetHeight = createImageDto.height;

    if (!targetWidth || !targetHeight) {
      if (format === 'square') {
        targetWidth = 1080;
        targetHeight = 1080;
      } else if (format === 'portrait') {
        targetWidth = 1080;
        targetHeight = 1920;
      } else {
        targetWidth = 1920;
        targetHeight = 1080;
      }
    }

    const promptText =
      createImageDto.text || `Reframe image to ${format} format`;
    const promptData = await this.promptsService.create(
      new PromptEntity({
        brandId: parent.brandId ?? user.brandId,
        category: PromptCategory.MODELS_PROMPT_IMAGE,
        model: MODEL_KEYS.REPLICATE_LUMA_REFRAME_IMAGE,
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
        category: IngredientCategory.IMAGE,
        extension: MetadataExtension.JPEG,
        generationPrompt: promptData.original,
        generationSeed: createImageDto.seed,
        height: targetHeight,
        model: MODEL_KEYS.REPLICATE_LUMA_REFRAME_IMAGE,
        negativePrompt: createImageDto.negativePrompt,
        organizationId: parent.organizationId ?? user.organizationId,
        parentId: parent.id,
        promptId: promptData.id,
        relationKind: IngredientRelationKind.DERIVATIVE,
        scope: createImageDto.scope,
        sourceIds: createImageDto.references,
        status: IngredientStatus.PROCESSING,
        tagIds: createImageDto.tags,
        transformations: [TransformationCategory.REFRAMED],
        width: targetWidth,
      });

    await this.imagesService.patch(ingredientData.id, {
      promptId: promptData.id,
    });

    const websocketUrl = WebSocketPaths.image(ingredientData.id);
    const activity = await this.activityRecorder.record({
      brandId: parent.brandId ?? user.brandId,
      entityId: ingredientData.id,
      entityModel: ActivityEntityModel.INGREDIENT,
      key: ActivityKey.IMAGE_REFRAME_PROCESSING,
      organizationId: user.organizationId,
      source: ActivitySource.IMAGE_REFRAME,
      userId: user.userId ?? user.id,
      value: JSON.stringify({
        ingredientId: ingredientData.id.toString(),
        model: MODEL_KEYS.REPLICATE_LUMA_REFRAME_IMAGE,
        sourceId: parent.id.toString(),
        type: 'transformation',
      }),
    });

    await this.websocketService.publishBackgroundTaskUpdate({
      activityId: activity.id.toString(),
      label: 'Image Reframe',
      progress: 0,
      room: getUserRoomName(user.id),
      status: 'processing',
      taskId: ingredientData.id.toString(),
      userId: user.id,
    });

    url = 'ReplicateService reframeImage';
    await this.dispatchReframe({
      createImageDto,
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

    return ingredientData;
  }

  private dispatchReframe(params: {
    createImageDto: CreateImageDto;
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
      createImageDto,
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
    return dispatchImageTransformation(
      {
        failedGenerationService: this.failedGenerationService,
        generationBilling: this.generationBilling,
        imagesService: this.imagesService,
        loggerService: this.loggerService,
        metadataService: this.metadataService,
      },
      {
        buildInput: async () => {
          const parentImageUrl = await this.processingMediaUrl(
            user.organizationId,
            parentId,
            'images',
          );
          const promptResult = await this.promptBuilderService.buildPrompt(
            MODEL_KEYS.REPLICATE_LUMA_REFRAME_IMAGE,
            {
              brand:
                ingredientData.brand &&
                typeof ingredientData.brand === 'object' &&
                'label' in ingredientData.brand &&
                typeof ingredientData.brand.label === 'string'
                  ? {
                      description:
                        typeof ingredientData.brand.description === 'string'
                          ? ingredientData.brand.description
                          : undefined,
                      label: ingredientData.brand.label,
                    }
                  : undefined,
              height: targetHeight,
              modelCategory:
                (request.selectedModel?.category as ModelCategory) ||
                ModelCategory.IMAGE_EDIT,
              prompt: promptData.original,
              references: [parentImageUrl],
              style: createImageDto.style,
              tags: createImageDto.tags?.map((tag) => tag.toString()) || [],
              width: targetWidth,
            },
            user.organizationId,
          );
          return promptResult.input;
        },
        ingredientData,
        logUrl: url,
        metadataFields: { promptId: promptData.id },
        metadataId,
        request,
        run: (input) =>
          this.replicateService.generateTextToImage(
            MODEL_KEYS.REPLICATE_LUMA_REFRAME_IMAGE,
            input,
          ),
        user,
        websocketUrl,
      },
    );
  }
}
