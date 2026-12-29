import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { MembersService } from '@api/collections/members/services/members.service';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import {
  isNativeSecondaryAppId,
  isReleaseItemId,
  type NativeSecondaryAppId,
} from '@genfeedai/contracts/constants';
import type { MemberAppsResponse } from '@genfeedai/contracts/interfaces';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import {
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common';

/**
 * #5502 personal native app installation for the caller's membership in their
 * session organization. Installing is presentation only: it never changes the
 * organization's module access, starts work or grants subscription or release
 * access, which every new piece of work checks on its own. Personal data is
 * never selected by query, so there is no tenant override here.
 */
@WithoutBrandLimit('own-account')
@AnyMemberWrite()
@AutoSwagger()
@Controller('members/me/apps')
@UseGuards(RolesGuard)
export class MemberAppsController {
  constructor(
    private readonly membersService: MembersService,
    private readonly moduleAccess: OrganizationModuleAccessService,
  ) {}

  @TenantReadPolicy('owner')
  @Get()
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findInstalledApps(
    @CurrentUser() user: User,
  ): Promise<MemberAppsResponse> {
    const { organizationId, userId } = this.readMembershipScope(user);
    const installedAppIds = await this.membersService.findInstalledAppIds(
      organizationId,
      userId,
    );
    if (!installedAppIds) {
      throw new NotFoundException('Member');
    }
    return { installedAppIds };
  }

  @Put(':appId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async installApp(
    @CurrentUser() user: User,
    @Param('appId') appId: string,
  ): Promise<MemberAppsResponse> {
    const nativeAppId = this.readNativeAppId(appId);
    // Unreleased apps are absent from the Store, so they cannot be installed
    // around it through the API either.
    if (
      isReleaseItemId(nativeAppId) &&
      !(await this.moduleAccess.isReleased(
        this.readMembershipScope(user).organizationId,
        nativeAppId,
      ))
    ) {
      throw new ForbiddenException(`${nativeAppId} is not available yet`);
    }
    return this.setAppInstalled(user, nativeAppId, true);
  }

  /** Uninstalling keeps projects, assets, workflows and history. */
  @Delete(':appId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  uninstallApp(
    @CurrentUser() user: User,
    @Param('appId') appId: string,
  ): Promise<MemberAppsResponse> {
    return this.setAppInstalled(user, this.readNativeAppId(appId), false);
  }

  private async setAppInstalled(
    user: User,
    appId: NativeSecondaryAppId,
    isInstalled: boolean,
  ): Promise<MemberAppsResponse> {
    const { organizationId, userId } = this.readMembershipScope(user);
    // Personal installation always belongs to the authenticated session,
    // including operator requests carrying a generic tenant query override.
    const installedAppIds = await runWithTenantContext(
      { organizationId },
      async () =>
        await this.membersService.setAppInstalled(
          organizationId,
          userId,
          appId,
          isInstalled,
        ),
    );
    if (!installedAppIds) {
      throw new NotFoundException('Member');
    }
    return { installedAppIds };
  }

  private readNativeAppId(appId: string): NativeSecondaryAppId {
    if (!isNativeSecondaryAppId(appId)) {
      throw new NotFoundException('App', appId);
    }
    return appId;
  }

  private readMembershipScope(user: User) {
    const userId = user.userId ?? user.id;
    if (!user.organizationId || !userId) {
      throw new BadRequestException('An active organization is required');
    }
    return { organizationId: user.organizationId, userId };
  }
}
