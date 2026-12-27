import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BRAND_PROFILE_GENERATION_CREDIT_COST } from '@api/collections/brands/constants/brand-profile.constant';
import { verifyBrandAccess } from '@api/collections/brands/controllers/brand-access.helpers';
import { BrandReadScopes } from '@api/collections/brands/decorators/brand-read-scopes.decorator';
import { ApplyBrandKitDto } from '@api/collections/brands/dto/apply-brand-kit.dto';
import { CrawlBrandKitDto } from '@api/collections/brands/dto/crawl-brand-kit.dto';
import { GenerateBrandVoiceDto } from '@api/collections/brands/dto/generate-brand-voice.dto';
import { ImportBrandKitAssetsDto } from '@api/collections/brands/dto/import-brand-kit-assets.dto';
import { ManualBrandKitDto } from '@api/collections/brands/dto/manual-brand-kit.dto';
import { ToggleBrandSkillDto } from '@api/collections/brands/dto/toggle-brand-skill.dto';
import { UpdateBrandAgentConfigDto } from '@api/collections/brands/dto/update-brand-agent-config.dto';
import { BrandVoiceGenerationExceptionFilter } from '@api/collections/brands/exceptions/brand-voice-generation-exception.filter';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { DefaultModelFieldsService } from '@api/collections/models/services/default-model-fields.service';
import { SkillsService } from '@api/collections/skills/services/skills.service';
import { toWorkflowSchedulePrincipal } from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import { BrandOsPreviewClaimDto } from '@api/endpoints/public/controllers/brand-os/brand-os-preview-claim.dto';
import { Credits } from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import type { ITenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.types';
import { ReturnsFreshVoice } from '@api/helpers/interceptors/voice-samples/voice-samples.interceptor';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ActivitySource, ApiKeyScope } from '@genfeedai/contracts';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import {
  BrandKitApplySerializer,
  BrandKitAssetImportSerializer,
  BrandKitSerializer,
  BrandOsDraftHandoffSerializer,
  BrandSerializer,
} from '@genfeedai/serializers';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';

/** The text models a brand's agent config picks, its own and per platform. */
function readAgentConfigModels(config: unknown): Array<string | undefined> {
  const { defaultModel, platformOverrides } = (config ?? {}) as {
    defaultModel?: string;
    platformOverrides?: Record<string, { defaultModel?: string } | undefined>;
  };
  return [
    defaultModel,
    ...Object.values(platformOverrides ?? {}).map(
      (override) => override?.defaultModel,
    ),
  ].filter(Boolean);
}

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('brands')
@UseGuards(RolesGuard)
@BrandReadScopes()
export class BrandsAgentConfigController {
  constructor(
    private readonly brandsService: BrandsService,
    private readonly ingredientsService: IngredientsService,
    private readonly skillsService: SkillsService,
    private readonly defaultModelFields: DefaultModelFieldsService,
  ) {}

  @Patch(':id/agent-config')
  @RequiredScopes(ApiKeyScope.BRANDS_WRITE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async updateAgentConfig(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() updateAgentConfigDto: UpdateBrandAgentConfigDto,
  ): Promise<JsonApiSingleResponse> {
    const organizationId = this.requireOrganizationId(user);
    await verifyBrandAccess(this.brandsService, id, user);

    if (updateAgentConfigDto.enabledSkills !== undefined) {
      await this.skillsService.assertAccessibleSkillSlugs(
        organizationId,
        updateAgentConfigDto.enabledSkills,
      );
    }

    if (
      updateAgentConfigDto.defaultAvatarIngredientId !== undefined &&
      updateAgentConfigDto.defaultAvatarIngredientId !== null
    ) {
      const avatarIngredient =
        await this.ingredientsService.findAvatarImageById(
          updateAgentConfigDto.defaultAvatarIngredientId,
          organizationId,
        );

      if (!avatarIngredient) {
        throw new BadRequestException(
          'Default avatar must reference an avatar image ingredient in this organization',
        );
      }
    }

    const pickedModels = readAgentConfigModels(updateAgentConfigDto);
    if (pickedModels.length > 0) {
      const brand = await this.brandsService.findOne({ id, organizationId });
      await this.defaultModelFields.assertCanWriteText({
        keys: pickedModels,
        organizationId,
        stored: readAgentConfigModels(brand?.agentConfig),
      });
    }

    const updatedBrand = await this.brandsService.updateAgentConfig(
      id,
      organizationId,
      updateAgentConfigDto,
      toWorkflowSchedulePrincipal(user),
    );

    if (!updatedBrand) {
      throw new HttpException(
        {
          detail: 'Brand not found',
          title: 'Not Found',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    return serializeSingle(request, BrandSerializer, updatedBrand);
  }

  @Post(':id/brand-kit/crawl')
  @RequiredScopes(ApiKeyScope.BRANDS_WRITE)
  @HttpCode(200)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async crawlBrandKitWebsite(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: CrawlBrandKitDto,
  ): Promise<JsonApiSingleResponse> {
    await verifyBrandAccess(this.brandsService, id, user);
    const organizationId = this.requireOrganizationId(user);
    const draft = await this.brandsService.crawlWebsiteBrandKitDraft(
      id,
      organizationId,
      dto,
    );

    return serializeSingle(request, BrandKitSerializer, draft);
  }

  @Post(':id/brand-kit/apply')
  @RequiredScopes(ApiKeyScope.BRANDS_WRITE)
  @HttpCode(200)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async applyBrandKitDraft(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: ApplyBrandKitDto,
  ): Promise<JsonApiSingleResponse> {
    await verifyBrandAccess(this.brandsService, id, user);
    const organizationId = this.requireOrganizationId(user);
    const result = await this.brandsService.applyBrandKitDraft(
      id,
      organizationId,
      dto,
      (user.userId ?? user.id)?.toString(),
    );

    return serializeSingle(request, BrandKitApplySerializer, result);
  }

  @Post(':id/brand-kit/manual')
  @RequiredScopes(ApiKeyScope.BRANDS_WRITE)
  @HttpCode(200)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async createManualBrandKitDraft(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: ManualBrandKitDto,
  ): Promise<JsonApiSingleResponse> {
    await verifyBrandAccess(this.brandsService, id, user);
    const organizationId = this.requireOrganizationId(user);
    const draft = await this.brandsService.buildManualBrandKitDraft(
      id,
      organizationId,
      dto,
    );

    return serializeSingle(request, BrandKitSerializer, draft);
  }

  @Post(':id/brand-kit/brand-os/claim')
  @RequiredScopes(ApiKeyScope.BRANDS_WRITE)
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async claimBrandOsPreview(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: BrandOsPreviewClaimDto,
  ): Promise<JsonApiSingleResponse> {
    await verifyBrandAccess(this.brandsService, id, user);
    const organizationId = this.requireOrganizationId(user);
    const handoff = await this.brandsService.claimBrandOsPreview(
      id,
      organizationId,
      dto.previewToken,
    );

    return serializeSingle(request, BrandOsDraftHandoffSerializer, handoff);
  }

  @TenantReadPolicy('selected')
  @Get(':id/brand-kit/brand-os')
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async readClaimedBrandOsPreview(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    await verifyBrandAccess(
      this.brandsService,
      id,
      user,
      resolveTenantReadScope(user),
    );
    const organizationId = this.requireOrganizationId(
      user,
      resolveTenantReadScope(user),
    );
    const handoff = await this.brandsService.readClaimedBrandOsPreview(
      id,
      organizationId,
    );

    return serializeSingle(request, BrandOsDraftHandoffSerializer, handoff);
  }

  @Post(':id/brand-kit/assets/import')
  @RequiredScopes(ApiKeyScope.BRANDS_WRITE)
  @HttpCode(200)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async importBrandKitAssets(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: ImportBrandKitAssetsDto,
  ): Promise<JsonApiSingleResponse> {
    await verifyBrandAccess(this.brandsService, id, user);

    const organizationId = user.organizationId?.toString();
    const userId = (user.userId ?? user.id)?.toString();

    if (!organizationId || !userId) {
      throw new HttpException(
        {
          detail: 'Organization and user context are required',
          title: 'Forbidden',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const result = await this.brandsService.importBrandKitAssets(
      id,
      organizationId,
      userId,
      dto,
    );

    return serializeSingle(request, BrandKitAssetImportSerializer, result);
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post(':id/agent-config/generate-voice')
  @RequiredScopes(ApiKeyScope.BRANDS_WRITE)
  @Credits({
    amount: BRAND_PROFILE_GENERATION_CREDIT_COST,
    description: 'AI brand profile generation',
    source: ActivitySource.SCRIPT,
  })
  @UseGuards(CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  @ReturnsFreshVoice()
  // The global filter rewrites `code` to the numeric status and drops `meta`,
  // so a classified failure needs this one to keep them for the client.
  @UseFilters(BrandVoiceGenerationExceptionFilter)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async generateBrandVoice(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() generateBrandVoiceDto: GenerateBrandVoiceDto,
  ) {
    // A URL-driven run never loads the path brand, so authorize it up front
    // rather than charging a generation for a brand outside the session org.
    await verifyBrandAccess(this.brandsService, id, user);
    const organizationId = this.requireOrganizationId(user);

    // The path brand is authoritative: it scopes the own-posts voice corpus
    // even when a website URL drives the brand context.
    generateBrandVoiceDto.brandId = id;

    const voice = await this.brandsService.generateBrandVoice(
      generateBrandVoiceDto,
      organizationId,
    );

    return { data: voice };
  }

  @Patch(':id/agent-config/enabled-skills')
  @RequiredScopes(ApiKeyScope.BRANDS_WRITE)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async updateEnabledSkills(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() toggleDto: ToggleBrandSkillDto,
  ): Promise<JsonApiSingleResponse> {
    const organizationId = this.requireOrganizationId(user);
    await this.skillsService.assertAccessibleSkillSlugs(
      organizationId,
      toggleDto.enabledSkills,
    );
    const updatedBrand = await this.brandsService.updateAgentConfig(
      id,
      organizationId,
      {
        enabledSkills: toggleDto.enabledSkills,
        useDefaultSkills: toggleDto.useDefaultSkills,
      } as UpdateBrandAgentConfigDto,
    );

    if (!updatedBrand) {
      throw new HttpException(
        {
          detail: 'Brand not found or update failed',
          title: 'Not Found',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    return serializeSingle(request, BrandSerializer, updatedBrand);
  }

  private requireOrganizationId(
    user: User,
    readScope?: ITenantReadScope,
  ): string {
    const organizationId = (
      readScope?.organizationId ?? user.organizationId
    )?.toString();

    if (!organizationId) {
      throw new HttpException(
        {
          detail: 'Organization context is required',
          title: 'Forbidden',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    return organizationId;
  }
}
