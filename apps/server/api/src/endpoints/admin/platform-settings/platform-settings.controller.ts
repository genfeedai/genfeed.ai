import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { UpdatePlatformSettingDto } from '@api/collections/platform-settings/dto/update-platform-setting.dto';
import { BrandVisionModelCatalogService } from '@api/collections/platform-settings/services/brand-vision-model-catalog.service';
import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { XMentionAccountsService } from '@api/collections/platform-settings/services/x-mention-accounts.service';
import { SuperAdminGuard } from '@api/common/guards/super-admin.guard';
import { IpWhitelistGuard } from '@api/endpoints/admin/guards/ip-whitelist.guard';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { ErrorResponse } from '@api/helpers/utils/error-response/error-response.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { NotificationsService } from '@api/services/notifications/notifications.service';
import { ApiKeyScope } from '@genfeedai/contracts';
import type { PlatformSetting } from '@genfeedai/prisma';
import {
  BrandVisionModelOptionsSerializer,
  PlatformSettingSerializer,
  XMentionAccountOptionsSerializer,
} from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { Body, Controller, Get, Patch, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('Admin / Platform Settings')
@Controller('admin/platform-settings')
@UseGuards(IpWhitelistGuard, SuperAdminGuard)
export class PlatformSettingsController {
  constructor(
    private readonly platformSettingsService: PlatformSettingsService,
    private readonly loggerService: LoggerService,
    private readonly notificationsService: NotificationsService,
    private readonly brandVisionModels: BrandVisionModelCatalogService,
    private readonly xMentionAccounts: XMentionAccountsService,
  ) {}

  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({ summary: 'Get platform-wide operator settings (singleton)' })
  async get(@Req() request: Request) {
    try {
      const settings = await this.platformSettingsService.getSingleton();
      return serializeSingle(
        request,
        PlatformSettingSerializer,
        await this.withDeploymentFacts(settings),
      );
    } catch (error) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'getPlatformSettings',
      );
    }
  }

  @Get('brand-vision-models')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    summary:
      'Catalog models an operator can pick for brand OCR and brand detection, with their per-second price',
  })
  async getBrandVisionModels(@Req() request: Request) {
    try {
      return serializeSingle(
        request,
        BrandVisionModelOptionsSerializer,
        await this.brandVisionModels.list(),
      );
    } catch (error) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'getBrandVisionModels',
      );
    }
  }

  @TenantReadPolicy('owner')
  @Get('x-mention-accounts')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    summary:
      'Connected X accounts of the current organization an operator can pick to receive X mentions',
  })
  async getXMentionAccounts(
    @Req() request: Request,
    @CurrentUser() user: User,
  ) {
    try {
      return serializeSingle(
        request,
        XMentionAccountOptionsSerializer,
        await this.xMentionAccounts.list(user.organizationId),
      );
    } catch (error) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'getXMentionAccounts',
      );
    }
  }

  @Patch()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @ApiOperation({
    summary: 'Update platform-wide operator settings (singleton)',
  })
  async update(
    @Req() request: Request,
    @Body() dto: UpdatePlatformSettingDto,
    @CurrentUser() user: User,
  ) {
    try {
      const settings = await this.platformSettingsService.updateSingleton(
        dto,
        user.organizationId,
      );
      return serializeSingle(
        request,
        PlatformSettingSerializer,
        await this.withDeploymentFacts(settings),
      );
    } catch (error) {
      return ErrorResponse.handle(
        error,
        this.loggerService,
        'updatePlatformSettings',
      );
    }
  }

  /** Adds the read-only deployment facts the admin page needs to explain a switch. */
  private async withDeploymentFacts(settings: PlatformSetting) {
    return {
      ...settings,
      isEmailDeliveryConfigured:
        await this.notificationsService.isEmailDeliveryConfigured(),
    };
  }
}
