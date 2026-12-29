import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { PatchStreakDto } from '@api/collections/streaks/dto/patch-streak.dto';
import { StreakCalendarQueryDto } from '@api/collections/streaks/dto/streak-calendar-query.dto';
import { StreaksService } from '@api/collections/streaks/services/streaks.service';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Req,
} from '@nestjs/common';

@WithoutBrandLimit('own-account')
@AnyMemberWrite()
@AutoSwagger()
@Controller('organizations/:organizationId/streaks')
export class StreaksController {
  constructor(private readonly streaksService: StreaksService) {}

  @TenantReadPolicy('owner')
  @Get('me')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getMyStreak(
    @Param('organizationId') organizationId: string,
    @CurrentUser() user: User,
    @Req() request: RequestWithContext,
  ) {
    const resolvedOrganizationId = this.assertUserOrgAccess(
      organizationId,
      user,
      request,
    );
    return this.streaksService.getStreakSummary(
      this.resolveUserId(user, request),
      resolvedOrganizationId,
    );
  }

  @TenantReadPolicy('owner')
  @Get('me/calendar')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getMyCalendar(
    @Param('organizationId') organizationId: string,
    @CurrentUser() user: User,
    @Req() request: RequestWithContext,
    @Query() query: StreakCalendarQueryDto,
  ) {
    const resolvedOrganizationId = this.assertUserOrgAccess(
      organizationId,
      user,
      request,
    );

    return this.streaksService.getCalendar(
      this.resolveUserId(user, request),
      resolvedOrganizationId,
      query.from ? new Date(query.from) : undefined,
      query.to ? new Date(query.to) : undefined,
    );
  }

  @Patch('me')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async patchMyStreak(
    @Param('organizationId') organizationId: string,
    @CurrentUser() user: User,
    @Req() request: RequestWithContext,
    @Body() dto: PatchStreakDto,
  ) {
    const resolvedOrganizationId = this.assertUserOrgAccess(
      organizationId,
      user,
      request,
    );

    if (dto.freeze === true) {
      const streak = await this.streaksService.useFreeze(
        this.resolveUserId(user, request),
        resolvedOrganizationId,
      );

      return {
        message: 'Freeze applied. Your streak is safe for today.',
        streakFreezes: streak.streakFreezes,
      };
    }

    throw new BadRequestException('No supported patch fields provided.');
  }

  private resolveOrganizationId(
    user: User,
    request: RequestWithContext,
  ): string {
    return String(request.context?.organizationId ?? user.organizationId ?? '');
  }

  private resolveUserId(user: User, request: RequestWithContext): string {
    return String(request.context?.userId ?? user.userId ?? user.id ?? '');
  }

  private assertUserOrgAccess(
    organizationId: string,
    user: User,
    request: RequestWithContext,
  ): string {
    const resolvedOrganizationId = this.resolveOrganizationId(user, request);

    if (!resolvedOrganizationId) {
      throw new BadRequestException('Organization mismatch');
    }

    if (request.context?.organizationId) {
      return resolvedOrganizationId;
    }

    if (resolvedOrganizationId !== organizationId) {
      throw new BadRequestException('Organization mismatch');
    }

    return resolvedOrganizationId;
  }
}
