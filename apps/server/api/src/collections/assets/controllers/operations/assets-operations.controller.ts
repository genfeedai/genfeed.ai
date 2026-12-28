/**
 * Assets Operations Controller
 * Handles AI asset generation.
 */

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ASSET_ORIGIN_GENERATION_PENDING } from '@api/collections/assets/constants/asset-origin.constant';
import { GenerateAssetDto } from '@api/collections/assets/dto/generate-asset.dto';
import { AssetsService } from '@api/collections/assets/services/assets.service';
import { resolveBrandKitGenerationSize } from '@api/collections/assets/utils/brand-kit-generation-size.util';
import { resolveBrandKitSlot } from '@api/collections/assets/utils/brand-kit-slot.util';
import { type BrandDocument } from '@api/collections/brands/schemas/brand.schema';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { ValidationException } from '@api/exceptions/validation.exception';
import { Credits } from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { EntityIdUtil } from '@api/helpers/utils/entity-id/entity-id.util';
import { InputValidationUtil } from '@api/helpers/utils/input-validation/input-validation.util';
import {
  returnNotFound,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { isCloudDeployment } from '@genfeedai/config';
import {
  ActivitySource,
  ApiKeyScope,
  AssetCategory,
  AssetParent,
  BrandKitSlot,
  ModelCategory,
} from '@genfeedai/contracts';
import {
  BRAND_BANNER_GENERATION_HEIGHT,
  BRAND_BANNER_GENERATION_WIDTH,
  CLOUD_QUALITY_IMAGE_MODEL_KEY,
  getBrandKitPlatformSlotSpec,
  LOWEST_COST_IMAGE_MODEL_KEY,
} from '@genfeedai/contracts/constants';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import { AssetSerializer } from '@genfeedai/serializers';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  Body,
  Controller,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';

/** What each logo variant must look like; the primary logo needs no note. */
const LOGO_VARIANT_PROMPTS: Partial<Record<BrandKitSlot, string>> = {
  [BrandKitSlot.LOGO_DARK]:
    ', drawn in light tones to sit on a dark background',
  [BrandKitSlot.LOGO_ICON]: ', as a compact icon mark with no text',
  [BrandKitSlot.LOGO_LIGHT]:
    ', drawn in dark tones to sit on a light background',
  [BrandKitSlot.LOGO_MONOCHROME]: ', in a single solid color',
  [BrandKitSlot.LOGO_WORDMARK]: ', as a wordmark of the brand name only',
};

function buildBrandAssetPrompt(
  brand: BrandDocument,
  promptPrefix: string,
  userPrompt: string,
): string {
  const brandInfo = [`${promptPrefix} for ${brand.label}`, userPrompt];

  if (brand.description) {
    brandInfo.push(brand.description);
  }

  if (brand.primaryColor && brand.primaryColor !== '#000000') {
    brandInfo.push(`Primary color: ${brand.primaryColor}`);
  }

  if (brand.secondaryColor && brand.secondaryColor !== '#FFFFFF') {
    brandInfo.push(`Secondary color: ${brand.secondaryColor}`);
  }

  brandInfo.push('Style: modern, clean, professional');

  return brandInfo.join('. ');
}

@AutoSwagger()
@Controller('assets')
@UseGuards(RolesGuard)
@OrganizationModule('playground')
export class AssetsOperationsController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly generationKinds: GenerationKindAccessService,
    private readonly configService: ConfigService,
    private readonly assetsService: AssetsService,
    private readonly brandsService: BrandsService,
    private readonly loggerService: LoggerService,
    private readonly promptBuilderService: PromptBuilderService,
    private readonly replicateService: ReplicateService,
  ) {}

  @RateLimit(RateLimitPresets.generationStart)
  @Post('generate')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @Credits({
    amount: 200, // price for nano banana
    description: 'Asset generation',
    source: ActivitySource.ASSET_GENERATION,
  })
  @UseGuards(CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async generate(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() generateAssetDto: GenerateAssetDto,
  ): Promise<JsonApiSingleResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    if (generateAssetDto.parentType !== AssetParent.BRAND) {
      throw new ValidationException(
        'Logo and banner generation requires a brand parent',
      );
    }
    const parentId = await EntityIdUtil.validate(
      generateAssetDto.parentId,
      'parentId',
    );

    const category = InputValidationUtil.validateString(
      generateAssetDto.category,
      'category',
      { maxLength: 50 },
    ).toUpperCase() as AssetCategory;

    const text = InputValidationUtil.validateString(
      generateAssetDto.text,
      'text',
    );

    if (![AssetCategory.LOGO, AssetCategory.BANNER].includes(category)) {
      throw new ValidationException('Invalid asset type');
    }

    const kitSlot = resolveBrandKitSlot(category, generateAssetDto.kitSlot);
    // A platform slot generates at that platform's ratio; the master banner
    // keeps the X header format.
    const platformSpec =
      kitSlot && kitSlot !== BrandKitSlot.BANNER_MASTER
        ? getBrandKitPlatformSlotSpec(kitSlot)
        : undefined;
    const { width, height } = platformSpec
      ? resolveBrandKitGenerationSize(platformSpec.width, platformSpec.height)
      : this.defaultSize(category);

    // The brand scopes the asset to its tenant; a brand that is not found in
    // the caller's organization must fail instead of generating for it.
    const brand = await this.brandsService.findOne({
      id: parentId,
      isDeleted: false,
      organizationId: user.organizationId,
    });

    if (!brand) {
      return returnNotFound('Brand', parentId);
    }
    await this.generationKinds.assertGenerationKindAllowed(
      user.organizationId,
      'image',
    );

    const selectedModel =
      this.configService.isProduction && isCloudDeployment()
        ? CLOUD_QUALITY_IMAGE_MODEL_KEY
        : LOWEST_COST_IMAGE_MODEL_KEY;

    const enhancedPrompt = buildBrandAssetPrompt(
      brand,
      platformSpec
        ? `Generate a professional ${platformSpec.platform ?? ''} ${
            platformSpec.kind === 'profile' ? 'profile image' : 'banner'
          } (${platformSpec.width}x${platformSpec.height})`
        : category === AssetCategory.BANNER
          ? 'Generate a professional wide banner (1500x500, 3:1)'
          : `Generate a professional logo (1024x1024)${
              kitSlot ? (LOGO_VARIANT_PROMPTS[kitSlot] ?? '') : ''
            }`,
      text,
    );

    // The placeholder stays invisible to brand readers (and the current logo or
    // banner stays in place) until the webhook uploads the output.
    const assetData = await this.assetsService.create({
      category,
      kitSlot,
      origin: ASSET_ORIGIN_GENERATION_PENDING,
      parentId,
      parentOrgId: user.organizationId,
      parentType: AssetParent.BRAND,
      userId: user.userId ?? user.id,
    });

    try {
      const { input: promptParams } =
        await this.promptBuilderService.buildPrompt(
          selectedModel as string,
          {
            brand: {
              label: brand.label,
              primaryColor: brand.primaryColor,
              secondaryColor: brand.secondaryColor,
              text: brand.text ?? undefined,
            },
            height,
            modelCategory: ModelCategory.IMAGE,
            prompt: enhancedPrompt,
            style: 'natural',
            width,
          },
          user.organizationId,
        );

      const generationId = await this.replicateService.generateTextToImage(
        selectedModel as string,
        promptParams,
      );

      if (!generationId) {
        throw new ValidationException('Failed to start image generation');
      }

      await this.assetsService.patch(assetData.id, {
        externalId: generationId,
      });

      this.loggerService.log(`${url} - Replicate generation started`, {
        assetId: assetData.id,
        category,
        generationId,
      });
    } catch (error: unknown) {
      // Drop the placeholder and let the error surface before the credits
      // interceptor charges the organization.
      this.loggerService.error(`${url} - Failed to start generation`, error);
      await this.assetsService.remove(assetData.id);
      throw error;
    }

    return serializeSingle(request, AssetSerializer, assetData);
  }

  private defaultSize(category: AssetCategory): {
    height: number;
    width: number;
  } {
    return category === AssetCategory.BANNER
      ? {
          height: BRAND_BANNER_GENERATION_HEIGHT,
          width: BRAND_BANNER_GENERATION_WIDTH,
        }
      : { height: 1024, width: 1024 };
  }
}
