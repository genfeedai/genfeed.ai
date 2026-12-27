import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { UpdateNewsletterSettingsDto } from '@api/collections/newsletter-sends/dto/update-newsletter-settings.dto';
import { NewsletterSettingsService } from '@api/collections/newsletter-sends/services/newsletter-settings.service';
import { NewsletterUsageService } from '@api/collections/newsletter-sends/services/newsletter-usage.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import type { INewsletterUsage } from '@genfeedai/contracts/interfaces';
import { NewsletterSettingsSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

/** The Newsletter Settings page: sender, footer, welcome email, plan usage (#9723). */
@AutoSwagger()
@ApiTags('Newsletters')
@AssignedBrandsOnly('content')
@Controller('brands/:brandId/newsletter')
@UseGuards(RolesGuard)
@OrganizationModule('publishing')
export class NewsletterSettingsController {
  constructor(
    private readonly brandAccess: BrandAccessService,
    private readonly settings: NewsletterSettingsService,
    private readonly usage: NewsletterUsageService,
  ) {}

  @TenantReadPolicy('owner')
  @Get('settings')
  async get(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('brandId') brandId: string,
  ) {
    await this.brandAccess.assert(user, brandId);
    const settings = await this.settings.get(user.organizationId, brandId);
    return serializeSingle(request, NewsletterSettingsSerializer, {
      ...settings,
      id: settings.id ?? brandId,
    });
  }

  @Patch('settings')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async update(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('brandId') brandId: string,
    @Body() dto: UpdateNewsletterSettingsDto,
  ) {
    await this.brandAccess.assert(user, brandId);
    return serializeSingle(
      request,
      NewsletterSettingsSerializer,
      await this.settings.update(user.organizationId, brandId, dto),
    );
  }

  @TenantReadPolicy('owner')
  @Get('usage')
  async getUsage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('brandId') brandId: string,
  ): Promise<{ data: INewsletterUsage }> {
    await this.brandAccess.assert(user, brandId);
    return { data: await this.usage.getUsage(user.organizationId) };
  }
}
