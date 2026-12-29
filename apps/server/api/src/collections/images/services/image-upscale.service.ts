import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import type { ImageEditDto } from '@api/collections/images/dto/image-edit.dto';
import { dispatchImageTransformation } from '@api/collections/images/services/image-transformation-dispatch.util';
import { ImagesService } from '@api/collections/images/services/images.service';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import type { RequestWithSelectedModel } from '@api/helpers/guards/models/request-with-selected-model.interface';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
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
export class ImageUpscaleService {
  constructor(
    private readonly generationKinds: GenerationKindAccessService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly configService: ConfigService,
    private readonly failedGenerationService: FailedGenerationService,
    private readonly imagesService: ImagesService,
    private readonly loggerService: LoggerService,
    private readonly metadataService: MetadataService,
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

  async upscaleImage(
    request: RequestWithSelectedModel,
    imageId: string,
    user: User,
    imageEditDto: ImageEditDto,
  ): Promise<IngredientDocument> {
    const url = `${LEGACY_CONTROLLER_NAME} upscaleImage`;
    this.loggerService.log(url, { body: imageEditDto, params: { imageId } });
    await this.generationKinds.assertGenerationKindAllowed(
      user.organizationId,
      'image',
    );

    const model = MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE;
    if (imageEditDto.model !== undefined && imageEditDto.model !== model) {
      throw new HttpException(
        {
          detail: 'This operation supports Topaz image upscaling only.',
          title: 'Unsupported image upscale model',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const parent = await this.imagesService.findOne(
      {
        id: imageId,
        organizationId: user.organizationId,
        isDeleted: false,
        OR: [
          { userId: user.userId ?? user.id },
          { organizationId: user.organizationId },
        ],
        category: IngredientCategory.IMAGE,
        ...brandRestrictionWhere(user),
      },
      [PopulatePatterns.metadataFull],
    );

    if (!parent) {
      throw new HttpException(
        {
          detail: 'Parent image is required',
          title: 'Invalid parent ingredient',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const imageUrl = await this.processingMediaUrl(
      user.organizationId,
      imageId,
      'images',
    );

    const { metadataData, ingredientData } =
      await this.sharedService.createMediaDocuments(user, {
        origin: IngredientOrigin.GENERATED,
        brandId: parent.brandId ?? undefined,
        category: IngredientCategory.IMAGE,
        extension: imageEditDto.outputFormat || MetadataExtension.JPG,
        model,
        organizationId: parent.organizationId ?? undefined,
        parentId: parent.id,
        relationKind: IngredientRelationKind.TRANSFORMATION,
        status: IngredientStatus.PROCESSING,
        transformations: [TransformationCategory.UPSCALED],
      });

    const activity = await this.activityRecorder.record({
      brandId: parent.brandId ?? user.brandId,
      entityId: ingredientData.id,
      entityModel: ActivityEntityModel.INGREDIENT,
      key: ActivityKey.IMAGE_UPSCALE_PROCESSING,
      organizationId: user.organizationId,
      source: ActivitySource.IMAGE_UPSCALE,
      userId: user.userId ?? user.id,
      value: JSON.stringify({
        ingredientId: ingredientData.id.toString(),
        model,
        sourceId: parent.id.toString(),
        type: 'transformation',
      }),
    });

    await this.websocketService.publishBackgroundTaskUpdate({
      activityId: activity.id.toString(),
      label: 'Image Upscale',
      progress: 0,
      room: getUserRoomName(user.id),
      status: 'processing',
      taskId: ingredientData.id.toString(),
      userId: user.id,
    });

    await this.dispatchUpscale(
      request,
      user,
      imageEditDto,
      imageUrl,
      ingredientData,
      metadataData.id,
    );
    return ingredientData;
  }

  private dispatchUpscale(
    request: RequestWithSelectedModel,
    user: User,
    imageEditDto: ImageEditDto,
    imageUrl: string,
    ingredientData: IngredientDocument,
    metadataId: string,
  ): Promise<void> {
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
          const promptResult = await this.promptBuilderService.buildPrompt(
            MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE,
            {
              modelCategory: ModelCategory.IMAGE_UPSCALE,
              prompt: '',
              references: [imageUrl],
              ...({
                enhance_model: imageEditDto.enhanceModel || 'Low Resolution V2',
                face_enhancement: imageEditDto.faceEnhancement !== false,
                face_enhancement_creativity:
                  imageEditDto.faceEnhancementCreativity ?? 0.5,
                face_enhancement_strength:
                  imageEditDto.faceEnhancementStrength ?? 0.8,
                output_format: imageEditDto.outputFormat || 'jpg',
                subject_detection:
                  imageEditDto.subjectDetection || 'Foreground',
                upscale_factor: imageEditDto.upscaleFactor || '4x',
              } as Record<string, unknown>),
            },
            user.organizationId,
          );
          return promptResult.input;
        },
        ingredientData,
        logUrl: `${LEGACY_CONTROLLER_NAME} upscaleImage`,
        metadataId,
        request,
        run: (input) =>
          this.replicateService.runModel(
            MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE,
            input,
          ),
        user,
        websocketUrl: `/images/${ingredientData.id}`,
      },
    );
  }
}
