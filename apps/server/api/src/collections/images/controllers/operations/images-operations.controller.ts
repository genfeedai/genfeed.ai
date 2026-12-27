import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import { EditImageDto } from '@api/collections/images/dto/edit-image.dto';
import { SplitImageDto } from '@api/collections/images/dto/split-image.dto';
import { ImageGenerationService } from '@api/collections/images/services/image-generation.service';
import { ImagesService } from '@api/collections/images/services/images.service';
import type {
  IngredientDocument,
  IngredientMetadataDocument,
} from '@api/collections/ingredients/schemas/ingredient.schema';
import { CreateTagDto } from '@api/collections/tags/dto/create-tag.dto';
import { TagsService } from '@api/collections/tags/services/tags.service';
import type { RequestWithContext as Request } from '@api/common/middleware/request-context.middleware';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import {
  Credits,
  DeferCreditsUntilModelResolution,
} from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { ApiKeyRoleGrant } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { UnclaimedAgentAccess } from '@api/helpers/guards/api-key/unclaimed-agent-access.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import {
  ModelsGuard,
  ValidateModel,
} from '@api/helpers/guards/models/models.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { MediaTaskModelService } from '@api/services/router/media-task-model.service';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  ActivityKey,
  ActivitySource,
  ApiKeyScope,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MemberRole,
  MetadataExtension,
  ModelCategory,
  TagCategory,
  TagKey,
} from '@genfeedai/contracts';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Req,
  SetMetadata,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';

const SPLIT_FRAME_PERSIST_CONCURRENCY = 4;

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('images')
@UseGuards(RolesGuard)
@OrganizationModule('playground')
export class ImagesOperationsController {
  constructor(
    private readonly configService: ConfigService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly filesClientService: FilesClientService,
    private readonly imagesService: ImagesService,
    private readonly loggerService: LoggerService,
    private readonly sharedService: SharedService,
    private readonly tagsService: TagsService,
    private readonly imageGenerationService: ImageGenerationService,
    private readonly mediaIssuer: AuthorizedMediaUrlService,
    private readonly mediaTaskModel: MediaTaskModelService,
  ) {}

  @Post()
  @RequiredScopes(ApiKeyScope.IMAGES_CREATE)
  @ApiKeyRoleGrant(ApiKeyScope.IMAGES_CREATE)
  @UnclaimedAgentAccess()
  @SetMetadata('roles', [
    'superadmin',
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
  ])
  @Credits({
    description: 'Image generation',
    settlement: 'completion',
    source: ActivitySource.IMAGE_GENERATION,
  })
  @DeferCreditsUntilModelResolution()
  @ValidateModel({ category: ModelCategory.IMAGE })
  @UseGuards(CreditsGuard, ModelsGuard)
  @UseInterceptors(CreditsInterceptor)
  @RateLimit({ limit: 30, scope: 'organization', windowMs: 60 * 1000 })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async create(
    @Req() request: Request,
    @Body() createImageDto: CreateImageDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    return this.imageGenerationService.generateImage(
      user,
      await this.mediaTaskModel.withPersonalDefault(
        'image',
        user,
        createImageDto,
      ),
      request,
    );
  }

  @Post(':id/edit')
  @RequiredScopes(ApiKeyScope.IMAGES_CREATE)
  @SetMetadata('roles', [
    'superadmin',
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
  ])
  @Credits({
    description: 'Image editing',
    settlement: 'completion',
    source: ActivitySource.IMAGE_GENERATION,
  })
  @DeferCreditsUntilModelResolution()
  @ValidateModel({ category: ModelCategory.IMAGE_EDIT })
  @UseGuards(CreditsGuard, ModelsGuard)
  @UseInterceptors(CreditsInterceptor)
  @RateLimit({ limit: 30, scope: 'organization', windowMs: 60 * 1000 })
  async edit(
    @Req() request: Request,
    @Param('id') id: string,
    @Body() dto: EditImageDto,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    return this.imageGenerationService.editImage(
      user,
      id,
      await this.mediaTaskModel.withPersonalEditDefault(user, dto),
      request,
    );
  }

  /**
   * Split a contact sheet image into individual frames and save them as ingredients
   */
  @Post(':id/split')
  @RequiredScopes(ApiKeyScope.IMAGES_CREATE)
  @SetMetadata('roles', [
    'superadmin',
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
  ])
  @RateLimit({ limit: 10, scope: 'organization', windowMs: 60 * 1000 })
  @LogMethod({ logEnd: true, logError: true, logStart: true })
  async splitContactSheet(
    @Req() _request: Request,
    @Param('id') id: string,
    @Body() splitImageDto: SplitImageDto,
    @CurrentUser() user: User,
  ): Promise<{
    data: { frames: Array<{ id: string; url: string | null; index: number }> };
  }> {
    if (!isEntityId(id)) {
      throw new HttpException(
        {
          detail: 'The provided image ID is not valid',
          title: 'Invalid ID',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const sourceImage = await this.imagesService.findOne(
      scopedWhere(user.organizationId, {
        id,
        ...brandRestrictionWhere(user),
      }),
      [PopulatePatterns.metadataFull],
    );

    if (!sourceImage) {
      throw new HttpException(
        {
          detail:
            'The specified image was not found or you do not have access to it',
          title: 'Image not found',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    // Extract metadata fields from source image to preserve in split frames
    const sourceMetadata =
      sourceImage.metadata as IngredientMetadataDocument | null;

    const imageUrl = this.configService.isAuthorizedMediaDeliveryEnabled
      ? ((
          await this.mediaIssuer.issueServerPublish(user.organizationId, [id])
        ).get(id) as string)
      : `${this.configService.ingredientsEndpoint}/images/${id}`;

    this.loggerService.log('Splitting contact sheet', {
      borderInset: splitImageDto.borderInset,
      gridCols: splitImageDto.gridCols,
      gridRows: splitImageDto.gridRows,
      sourceImageId: id,
    });

    // Call files microservice to split and upload frames directly to storage
    const { frames } = await this.filesClientService.splitImageAndUpload(
      imageUrl,
      splitImageDto.gridRows,
      splitImageDto.gridCols,
      splitImageDto.borderInset,
    );

    this.loggerService.log(`Split and uploaded ${frames.length} frames`);

    // Find or create "splitted" tag
    let splittedTag = await this.tagsService.findOne({
      category: TagCategory.INGREDIENT,
      key: TagKey.SPLITTED,
      organizationId: user.organizationId,
    });

    if (!splittedTag) {
      splittedTag = await this.tagsService.create({
        category: TagCategory.INGREDIENT,
        key: TagKey.SPLITTED,
        label: 'Splitted',
        organizationId: user.organizationId,
      } as unknown as CreateTagDto);
    }

    const frameResults = await this.createSplitFrames({
      frames,
      parentId: id,
      sourceImage,
      sourceMetadata,
      tagId: splittedTag.id,
      user,
    });

    // Create activity for the split operation
    await this.activityRecorder.record({
      brandId: sourceImage.brandId ?? undefined,
      key: ActivityKey.IMAGE_GENERATED,
      organizationId: user.organizationId,
      source: ActivitySource.IMAGE_GENERATION,
      userId: user.userId ?? user.id,
      value: JSON.stringify({
        frameCount: frameResults.length,
        frameIds: frameResults.map((f) => f.id),
        sourceImageId: id,
        type: 'contact-sheet-split',
      }),
    });

    this.loggerService.log('Contact sheet split complete', {
      frameCount: frameResults.length,
      sourceImageId: id,
    });

    return {
      data: {
        frames: frameResults,
      },
    };
  }

  private async createSplitFrames(params: {
    frames: Array<{
      height: number;
      index: number;
      s3Key: string;
      size: number;
      url: string;
      width: number;
    }>;
    parentId: string;
    sourceImage: IngredientDocument;
    sourceMetadata: IngredientMetadataDocument | null;
    tagId: string;
    user: User;
  }): Promise<
    Array<{
      id: string;
      ingredientId: string;
      index: number;
      url: string | null;
    }>
  > {
    const { frames, parentId, sourceImage, sourceMetadata, tagId, user } =
      params;
    const results: Array<{
      id: string;
      ingredientId: string;
      index: number;
      url: string | null;
    }> = [];

    for (
      let start = 0;
      start < frames.length;
      start += SPLIT_FRAME_PERSIST_CONCURRENCY
    ) {
      const batch = frames.slice(
        start,
        start + SPLIT_FRAME_PERSIST_CONCURRENCY,
      );
      const batchResults = await Promise.all(
        batch.map(async (frame, offset) => {
          const frameIndex = frame.index ?? start + offset;
          const { ingredientData } =
            await this.sharedService.createMediaDocuments(user, {
              origin: IngredientOrigin.GENERATED,
              assistant:
                typeof sourceMetadata?.assistant === 'string'
                  ? sourceMetadata.assistant
                  : undefined,
              brandId: sourceImage.brandId,
              category: IngredientCategory.IMAGE,
              extension: sourceMetadata?.extension || MetadataExtension.JPEG,
              externalId:
                typeof sourceMetadata?.externalId === 'string'
                  ? sourceMetadata.externalId
                  : undefined,
              externalProvider:
                typeof sourceMetadata?.externalProvider === 'string'
                  ? sourceMetadata.externalProvider
                  : undefined,
              generationSeed:
                typeof sourceMetadata?.seed === 'number'
                  ? sourceMetadata.seed
                  : undefined,
              height: frame.height || 0,
              label: `Frame ${frameIndex + 1}`,
              model: sourceMetadata?.model,
              organizationId: user.organizationId,
              parentId,
              promptId: sourceMetadata?.promptId ?? undefined,
              status: IngredientStatus.GENERATED,
              style: sourceMetadata?.style ?? undefined,
              tagIds: [tagId],
              width: frame.width || 0,
            });
          const ingredientId = ingredientData.id.toString();
          await this.imagesService.patch(ingredientData.id, {
            ...(frame.s3Key ? { s3Key: frame.s3Key } : {}),
            status: IngredientStatus.GENERATED,
          });
          return {
            id: ingredientId,
            index: frameIndex,
            ingredientId,
            url: this.configService.isAuthorizedMediaDeliveryEnabled
              ? null
              : frame.url ||
                `${this.configService.ingredientsEndpoint}/images/${ingredientId}`,
          };
        }),
      );
      results.push(...batchResults);
    }

    return results;
  }
}
