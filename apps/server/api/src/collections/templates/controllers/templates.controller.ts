import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { CreateTemplateDto } from '@api/collections/templates/dto/create-template.dto';
import { SuggestTemplatesDto } from '@api/collections/templates/dto/suggest-templates.dto';
import { TemplatesQueryDto } from '@api/collections/templates/dto/templates-query.dto';
import { UpdateTemplateDto } from '@api/collections/templates/dto/update-template.dto';
import { UseTemplateDto } from '@api/collections/templates/dto/use-template.dto';
import { TemplatesService } from '@api/collections/templates/services/templates.service';
import {
  Credits,
  DeferCreditsUntilModelResolution,
} from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import type { CreditsGuardRequest } from '@api/helpers/guards/credits/credits.guard';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { SubscriptionGuard } from '@api/helpers/guards/subscription/subscription.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { finalizeDeferredTextCredits } from '@api/helpers/utils/credits/finalize-deferred-credits.util';
import {
  assertOrganizationCreditsAvailable,
  getDefaultTextMinimumCredits,
} from '@api/helpers/utils/credits/organization-credits-gate.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { TemplateFilterUtil } from '@api/helpers/utils/template-filter/template-filter.util';
import { ActivitySource, ByokProvider } from '@genfeedai/contracts';
import { TemplateSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@AutoSwagger()
@ApiTags('Templates')
@AssignedBrandsOnly('content')
@Controller('templates')
@UseInterceptors(CreditsInterceptor)
export class TemplatesController {
  constructor(
    private readonly templatesService: TemplatesService,
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly modelsService: ModelsService,
  ) {}

  /**
   * Create a new template
   */
  @Post()
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async create(
    @Req() request: Request,
    @Body() dto: CreateTemplateDto,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    const template = await this.templatesService.create(
      dto,
      organization,
      user.id,
    );
    return serializeSingle(request, TemplateSerializer, template);
  }

  /**
   * Get all templates
   * Uses TemplateFilterUtil for consistent filter building
   */
  @TenantReadPolicy('selected')
  @Get()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: TemplatesQueryDto,
  ) {
    const readScope = resolveTenantReadScope(user);
    const organization = readScope.organizationId;

    const filters = TemplateFilterUtil.buildTemplateFilters(query);

    const templates = await this.templatesService.findAll(
      organization,
      filters,
    );

    return serializeCollection(request, TemplateSerializer, templates);
  }

  /**
   * Get one template
   */
  @TenantReadPolicy('selected')
  @Get(':templateId')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOne(
    @Req() request: Request,
    @Param('templateId') templateId: string,
    @CurrentUser() user: User,
  ) {
    const readScope = resolveTenantReadScope(user);
    const organization = readScope.organizationId;
    const template = await this.templatesService.findOne(
      templateId,
      organization,
    );
    return serializeSingle(request, TemplateSerializer, template);
  }

  /**
   * Update template
   */
  @Patch(':templateId')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async update(
    @Req() request: Request,
    @Param('templateId') templateId: string,
    @Body() dto: UpdateTemplateDto,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    const template = await this.templatesService.update(
      templateId,
      dto,
      organization,
    );
    return serializeSingle(request, TemplateSerializer, template);
  }

  /**
   * Delete template
   */
  @Delete(':templateId')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async remove(
    @Param('templateId') templateId: string,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    await this.templatesService.remove(templateId, organization);
    return { message: 'Template deleted successfully' };
  }

  /**
   * Use template (fill variables)
   */
  @Post(':templateId/use')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @UseGuards(SubscriptionGuard, CreditsGuard)
  @Credits({
    allowByokBypass: true,
    description: 'Template AI refinement (text model)',
    provider: ByokProvider.OPENROUTER,
    source: ActivitySource.SCRIPT,
  })
  @DeferCreditsUntilModelResolution()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async useTemplate(
    @Req() req: Request,
    @Body() dto: UseTemplateDto,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    const creditsConfig = (req as CreditsGuardRequest).creditsConfig;
    if (dto.additionalInstructions?.trim() && !creditsConfig?.isByokBypass) {
      await assertOrganizationCreditsAvailable(
        this.creditsUtilsService,
        organization,
        await getDefaultTextMinimumCredits(this.modelsService),
      );
    }
    let billedCredits = 0;
    const result = await this.templatesService.useTemplate(
      dto,
      organization,
      user.id,
      (amount) => {
        billedCredits += amount;
      },
      creditsConfig?.byokApiKeyOverride,
    );
    finalizeDeferredTextCredits(req, billedCredits);
    return result; // Returns filled template content, not a template document
  }

  /**
   * Get template suggestions
   */
  @Post('suggest')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  @UseGuards(SubscriptionGuard, CreditsGuard)
  @Credits({
    allowByokBypass: true,
    description: 'Template suggestion ranking (text model)',
    provider: ByokProvider.OPENROUTER,
    source: ActivitySource.SCRIPT,
  })
  @DeferCreditsUntilModelResolution()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async suggestTemplates(
    @Req() request: Request,
    @Body() dto: SuggestTemplatesDto,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    const creditsConfig = (request as CreditsGuardRequest).creditsConfig;
    if (!creditsConfig?.isByokBypass) {
      await assertOrganizationCreditsAvailable(
        this.creditsUtilsService,
        organization,
        await getDefaultTextMinimumCredits(this.modelsService),
      );
    }
    let billedCredits = 0;
    const templates = await this.templatesService.suggestTemplates(
      dto,
      organization,
      (amount) => {
        billedCredits += amount;
      },
      creditsConfig?.byokApiKeyOverride,
    );
    finalizeDeferredTextCredits(request, billedCredits);
    return serializeCollection(request, TemplateSerializer, {
      docs: templates,
    });
  }
}
