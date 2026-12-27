import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { GetOptimalTimeDto } from '@api/collections/schedules/dto/optimal-time.dto';
import { PostSpacingDto } from '@api/collections/schedules/dto/post-spacing.dto';
import { ReleaseSpacingQueryDto } from '@api/collections/schedules/dto/release-spacing-query.dto';
import { PostSpacingService } from '@api/collections/schedules/services/post-spacing.service';
import { SchedulesService } from '@api/collections/schedules/services/schedules.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import {
  API_KEY_CONNECTED_ACCOUNT_READ_SCOPES,
  API_KEY_POST_READ_SCOPES,
  API_KEY_POSTING_CONFIGURATION_SCOPES,
} from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { MemberRole, TargetValidationState } from '@genfeedai/contracts';
import type { ValidateChannelTargetSettingsInput } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

@AutoSwagger()
@ApiTags('Schedules')
@OrganizationModule('publishing')
@Controller('schedules')
export class SchedulesController {
  constructor(
    private readonly schedulesService: SchedulesService,
    private readonly spacing: PostSpacingService,
  ) {}

  @WithoutBrandLimit('shared-catalog')
  @Get('channel-capabilities')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  listChannelCapabilities(
    @Query('includeHidden') includeHidden?: string,
    @Query('includePlanned') includePlanned?: string,
  ) {
    return this.schedulesService.listChannelCapabilities({
      includeHidden: this.parseBooleanQuery(includeHidden),
      includePlanned: this.parseBooleanQuery(includePlanned),
    });
  }

  @WithoutBrandLimit('shared-catalog')
  @Get('channel-capabilities/:platform')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  getChannelCapability(@Param('platform') platform: string) {
    return this.schedulesService.getChannelCapability(platform);
  }

  @AssignedBrandsOnly('content')
  @Post('channel-capabilities/validate')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async validateChannelTargetSettings(
    @Body() input: ValidateChannelTargetSettingsInput, // body-validation-audit: ignore - parsed by the channel target zod schema before any lookup
    @CurrentUser() user: User,
  ) {
    const validation =
      this.schedulesService.validateChannelTargetSettings(input);
    if (
      !validation.valid ||
      !input.credentialId ||
      !input.scheduledDate ||
      input.publishMode === 'draft'
    )
      return validation;
    if (
      user.isApiKey &&
      !API_KEY_POST_READ_SCOPES.some((scope) => user.scopes?.includes(scope))
    )
      return validation;
    const warnings = await this.spacing.warnings(user, [
      { credentialId: input.credentialId, at: new Date(input.scheduledDate) },
    ]);
    return warnings.length
      ? {
          ...validation,
          validationState: TargetValidationState.WARNING,
          warnings: [...validation.warnings, ...warnings],
        }
      : validation;
  }

  @AssignedBrandsOnly('content')
  @Post('spacing')
  @ApiKeyReadAccess()
  @RequiredScopes(...API_KEY_POST_READ_SCOPES)
  async releaseSpacing(
    @Body() dto: ReleaseSpacingQueryDto,
    @CurrentUser() user: User,
  ) {
    return { warnings: await this.spacing.forReleases(user, dto.releaseIds) };
  }

  @AssignedBrandsOnly('content')
  @Get('spacing/:credentialId')
  @TenantReadPolicy('selected')
  @RequiredScopes(...API_KEY_CONNECTED_ACCOUNT_READ_SCOPES)
  readSpacing(
    @Param('credentialId') credentialId: string,
    @CurrentUser() user: User,
  ) {
    return this.spacing.setting(
      { ...user, organizationId: resolveTenantReadScope(user).organizationId },
      credentialId,
    );
  }

  @AssignedBrandsOnly('content')
  @Put('spacing/:credentialId')
  @UseGuards(RolesGuard)
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
  @RequiredScopes(...API_KEY_POSTING_CONFIGURATION_SCOPES)
  updateSpacing(
    @Param('credentialId') credentialId: string,
    @Body() dto: PostSpacingDto,
    @CurrentUser() user: User,
  ) {
    return this.spacing.setting(user, credentialId, dto.minimumGapMinutes);
  }

  /**
   * Get the best posting time: learned from the organization's own measured
   * posts, or labelled default times when there is not enough data.
   */
  @AssignedBrandsOnly('content')
  @Post('optimal')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getOptimalTime(
    @Body() dto: GetOptimalTimeDto,
    @CurrentUser() user: User,
  ) {
    return await this.schedulesService.getOptimalTime(dto, user.organizationId);
  }

  private parseBooleanQuery(value?: string): boolean | undefined {
    if (value === undefined) {
      return undefined;
    }

    return ['1', 'true', 'yes'].includes(value.toLowerCase());
  }
}
