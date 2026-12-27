import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { PersonasService } from '@api/collections/personas/services/personas.service';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { extractRequestContext } from '@api/helpers/utils/auth/auth.util';
import {
  bindKleinGrants,
  kleinPreviewIds,
} from '@api/helpers/utils/credits/klein-reference.util';
import { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import { EstimateGenerationCreditsDto } from '@api/services/router/dto/estimate-generation-credits.dto';
import { SelectModelDto } from '@api/services/router/dto/select-model.dto';
import { ModelRecommendation } from '@api/services/router/interfaces/router.interfaces';
import { RouterService } from '@api/services/router/router.service';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import {
  CLOUD_QUALITY_IMAGE_MODEL_KEY,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import type { AgentGenerationQuote } from '@genfeedai/contracts/interfaces';
import { AUTO_MODEL_REASONS } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Body, Controller, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

@AutoSwagger()
@ApiTags('router')
@AssignedBrandsOnly('content')
@Controller('router')
@ApiBearerAuth()
export class RouterController {
  constructor(
    private readonly routerService: RouterService,
    private readonly logger: LoggerService,
    private readonly estimateService: AgentGenerationEstimateService,
    private readonly brandAccess: BrandAccessService,
    private readonly personas: PersonasService,
    private readonly config: ConfigService,
  ) {}

  @AnyMemberWrite()
  @Post('select-model')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    description:
      'Analyzes the user prompt and requirements to recommend the best model for content generation. ' +
      'Uses rule-based routing to match prompts with model capabilities without additional AI calls.',
    summary: 'Select optimal AI model based on prompt and requirements',
  })
  @ApiResponse({
    description: 'Model recommendation returned successfully',
    schema: {
      properties: {
        alternatives: {
          items: {
            properties: {
              model: { type: 'string' },
              reason: { type: 'string' },
              score: { type: 'number' },
            },
            type: 'object',
          },
          type: 'array',
        },
        analysis: {
          properties: {
            complexity: {
              enum: ['simple', 'medium', 'complex'],
              type: 'string',
            },
            detectedFeatures: { items: { type: 'string' }, type: 'array' },
            hasQualityIndicators: { type: 'boolean' },
            hasSpeedIndicators: { type: 'boolean' },
          },
          type: 'object',
        },
        autoModel: {
          description: 'What put the model ahead of the next best one',
          properties: {
            prioritize: {
              enum: ['balanced', 'quality', 'speed', 'cost'],
              type: 'string',
            },
            reasons: {
              items: { enum: [...AUTO_MODEL_REASONS], type: 'string' },
              type: 'array',
            },
            strengths: { items: { type: 'string' }, type: 'array' },
          },
          type: 'object',
        },
        modelDetails: {
          properties: {
            category: { type: 'string' },
            cost: { type: 'number' },
            id: { type: 'string' },
            key: { type: 'string' },
            provider: { type: 'string' },
          },
          type: 'object',
        },
        reason: {
          description: 'Human-readable explanation for the selection',
          example: 'best fit for highest quality; strong at photorealistic',
          type: 'string',
        },
        resolution: {
          description:
            'The resolution Auto chose for a video that named none. Absent when the model default applies',
          example: '720p',
          type: 'string',
        },
        selectedModel: {
          description: 'The recommended model key',
          example: CLOUD_QUALITY_IMAGE_MODEL_KEY,
          type: 'string',
        },
      },
      type: 'object',
    },
    status: 200,
  })
  @ApiResponse({
    description: 'Selected model not found in database',
    status: 404,
  })
  @ApiResponse({
    description: 'Unauthorized - Invalid or missing JWT token',
    status: 401,
  })
  async selectModel(
    @Body() selectModelDto: SelectModelDto,
  ): Promise<ModelRecommendation> {
    const url = `${RouterController.name} selectModel`;

    this.logger.debug(`${url} started`, {
      category: selectModelDto.category,
      promptLength: selectModelDto.prompt.length,
    });

    const recommendation = await this.routerService.selectModel({
      category: selectModelDto.category,
      dimensions: selectModelDto.dimensions,
      duration: selectModelDto.duration,
      outputs: selectModelDto.outputs,
      prioritize: selectModelDto.prioritize,
      prompt: selectModelDto.prompt,
      requiresNativeExtend: selectModelDto.requiresNativeExtend,
      requiresSourceVideoEdit: selectModelDto.requiresSourceVideoEdit,
      speech: selectModelDto.speech,
      task: selectModelDto.task,
    });

    this.logger.log(`${url} completed`, {
      category: selectModelDto.category,
      selectedModel: recommendation.selectedModel,
    });

    return recommendation;
  }

  @AnyMemberWrite()
  @RateLimit(RateLimitPresets.quote)
  @Post('estimate-generation-credits')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    description:
      '#4672 Manual-mode review card estimate: resolves the concrete, ' +
      "organization-enabled model the Agent's request would use and prices " +
      'it with duration/resolution/output multipliers. Never 4xx/5xx on a ' +
      'pricing miss — the response instead carries `isAvailable: false` so ' +
      'the review card can still show with the estimate marked unavailable.',
    summary: 'Estimate the credit cost of an Agent generation before review',
  })
  @ApiResponse({
    description: 'Estimate computed (or reported unavailable)',
    status: 200,
  })
  @ApiResponse({
    description: 'Unauthorized - Invalid or missing JWT token',
    status: 401,
  })
  async estimateGenerationCredits(
    @Body() body: EstimateGenerationCreditsDto,
    @CurrentUser() user: User,
  ): Promise<AgentGenerationQuote> {
    const url = `${RouterController.name} estimateGenerationCredits`;
    // organizationId is never trusted from the request body — a caller must
    // not be able to price (or discover) another organization's enabled
    // models.
    const { organizationId } = extractRequestContext(user);

    this.logger.debug(`${url} started`, {
      category: body.category,
      organizationId,
    });

    const kleinGrants = await this.previewGrants(body, user);
    const estimate = await this.estimateService.estimate({
      ...(kleinGrants ? { kleinGrants } : {}),
      aspectRatio: body.aspectRatio,
      autoSelectModel: body.autoSelectModel,
      brandId: body.brandId,
      category: body.category,
      duration: body.duration,
      editSize: body.editSize,
      referenceUrls: body.referenceUrls,
      hasImageInput: body.hasImageInput,
      height: body.height,
      isAudioEnabled: body.isAudioEnabled,
      modelKey: body.modelKey,
      organizationId,
      outputs: body.outputs,
      prioritize: body.prioritize,
      prompt: body.prompt,
      quality: body.quality,
      requiresEndFrame: body.requiresEndFrame,
      resolution: body.resolution,
      speech: body.speech,
      userId: user.userId ?? user.id,
      width: body.width,
    });

    this.logger.log(`${url} completed`, {
      isAvailable: estimate.isAvailable,
      modelKey: estimate.modelKey,
      unavailableReason: estimate.unavailableReason,
      organizationId,
    });

    return estimate;
  }

  private async previewGrants(body: EstimateGenerationCreditsDto, user: User) {
    if (
      body.modelKey !==
        MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B ||
      !body.referenceUrls?.length
    )
      return;
    const ids = kleinPreviewIds(this.config, body.referenceUrls);
    const ingredientIds = ids.filter(Boolean);
    const brandId = body.brandId || user.brandId;
    if (!brandId || !ingredientIds.length) return;
    await this.brandAccess.assert(user, brandId);
    const { grantedAvatarOwners } =
      await this.personas.resolveCharacterReferences({
        brandId,
        ingredientIds,
        organizationId: user.organizationId,
        path: 'image',
      });
    return bindKleinGrants(
      brandId,
      ids,
      body.referenceUrls,
      grantedAvatarOwners,
    );
  }
}
