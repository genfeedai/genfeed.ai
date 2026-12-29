import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { SettingsService } from '@api/collections/settings/services/settings.service';
import {
  getCanonicalId,
  nestedSettingsRecord,
  readObjectRecord,
} from '@api/collections/users/controllers/users-relationships.helpers';
import {
  buildUserListFilters,
  buildUserOrderBy,
  USER_DETAIL_POPULATE,
} from '@api/collections/users/controllers/users-search.helpers';
import { AdminUpdateUserProfileDto } from '@api/collections/users/dto/admin-update-user-profile.dto';
import { CreateAvatarUploadDto } from '@api/collections/users/dto/create-avatar-upload.dto';
import { RecordSignupAttributionDto } from '@api/collections/users/dto/record-signup-attribution.dto';
import { UpdateAssetGateDto } from '@api/collections/users/dto/update-asset-gate.dto';
import { UpdateUserDto } from '@api/collections/users/dto/update-user.dto';
import { UpdateUserOnboardingDto } from '@api/collections/users/dto/update-user-onboarding.dto';
import { UsersQueryDto } from '@api/collections/users/dto/users-query.dto';
import { UserOnboardingCompletionService } from '@api/collections/users/services/user-onboarding-completion.service';
import { UsersService } from '@api/collections/users/services/users.service';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import { UserAccessCacheService } from '@api/common/services/user-access-cache.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import {
  getIsSuperAdmin,
  getStripeSubscriptionStatus,
} from '@api/helpers/utils/auth/auth.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  returnNotFound,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope, SubscriptionStatus } from '@genfeedai/contracts';
import {
  type ISubscriptionsService,
  SUBSCRIPTIONS_SERVICE,
} from '@genfeedai/contracts/interfaces/billing';
import { UserSerializer } from '@genfeedai/serializers';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import type { Request } from 'express';

@WithoutBrandLimit('own-account')
@AutoSwagger()
@Controller('users')
@UseGuards(RolesGuard)
export class UsersController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly brandsService: BrandsService,
    private readonly usersService: UsersService,
    @Inject(SUBSCRIPTIONS_SERVICE)
    private readonly subscriptionsService: ISubscriptionsService,
    private readonly filesClientService: FilesClientService,
    private readonly userAccessCacheService: UserAccessCacheService,
    private readonly settingsService: SettingsService,
    private readonly userOnboardingCompletionService: UserOnboardingCompletionService,
  ) {}

  private isActiveSubscriptionStatus(value: unknown): boolean {
    const { ACTIVE, TRIALING } = SubscriptionStatus;
    return value === ACTIVE || value === TRIALING;
  }

  private canAccessUser(targetUserId: string, currentUser: User): boolean {
    return (
      getIsSuperAdmin(currentUser) ||
      (currentUser.userId || currentUser.id) === targetUserId
    );
  }

  /** The nested settings expose only live favorites of the caller's org. */
  private async withLiveFavoriteWorkflowIds<T extends object>(
    userData: T,
    organizationId: string,
  ): Promise<T> {
    const settings = readObjectRecord(nestedSettingsRecord(userData));
    if (!getCanonicalId(settings)) {
      return userData;
    }

    return {
      ...userData,
      settings: await this.settingsService.withLiveFavoriteWorkflowIds(
        settings,
        organizationId,
      ),
    };
  }

  private async setBrandSelectionForUser(
    user: User,
    selectedBrandId: string | null,
  ): Promise<void> {
    if (selectedBrandId === null) {
      // currentBrandId is a required per-member invariant (#5219) — a member
      // always has a current brand, so there is no "clear" operation anymore.
      throw new BadRequestException(
        'selectedBrandId cannot be cleared: choose another brand instead.',
      );
    }

    await this.brandsService.selectBrandForUser(
      selectedBrandId,
      user.userId ?? user.id,
      user.organizationId,
      user,
    );

    await this.userAccessCacheService.invalidateAll(user.userId ?? user.id);
  }

  @Get()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @SetMetadata('roles', ['superadmin'])
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findAll(
    @Req() request: Request,
    @Query() query: UsersQueryDto,
  ): Promise<unknown> {
    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    const isDeleted = QueryDefaultsUtil.getIsDeletedDefault(query.isDeleted);
    const data = await this.usersService.findAll(
      {
        include: { lifecycleEmailPreference: true, signupAttribution: true },
        orderBy: buildUserOrderBy(query.sort),
        where: {
          isDeleted,
          AND: buildUserListFilters(query.search, query.standing),
        },
      },
      options,
    );
    return serializeCollection(request, UserSerializer, data);
  }

  @TenantReadPolicy('owner')
  @Get('me')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findMe(@Req() request: RequestWithContext, @CurrentUser() user: User) {
    const subscriptionStatus = getStripeSubscriptionStatus(user, request);
    const userId = user.userId ?? user.id;
    // The tenant interceptor binds the active organization from the request
    // context first; token metadata can lag behind an organization switch.
    const organizationId =
      request.context?.organizationId ?? user.organizationId;

    // Subscriptions are billed per organization: look up the user's
    // subscription in the active organization, never across tenants.
    let dbSubscription = await this.subscriptionsService.findOne({
      userId: userId,
      ...(organizationId ? { organizationId } : {}),
    });

    if (!dbSubscription && organizationId) {
      dbSubscription = await this.subscriptionsService.findOne({
        organizationId: organizationId,
      });
    }

    const hasActiveDbSubscription = this.isActiveSubscriptionStatus(
      dbSubscription?.status,
    );

    const hasAccessByEntitlement =
      getIsSuperAdmin(user, request) ||
      this.isActiveSubscriptionStatus(subscriptionStatus) ||
      hasActiveDbSubscription;

    let data = await this.usersService.findOne({
      id: userId,
    });

    if (!data) {
      return returnNotFound(this.constructorName, user.userId ?? user.id);
    }

    // Auto-complete onboarding for records missing the onboarding flag
    // and for entitled users whose DB onboarding flag fell out of sync.
    if (!data.isOnboardingCompleted) {
      const hasField = await this.usersService.hasOnboardingField(data.id);

      if (!hasField || hasAccessByEntitlement) {
        data = await this.usersService.patch(data.id.toString(), {
          isOnboardingCompleted: true,
          onboardingStepsCompleted: ['brand', 'providers', 'summary'],
        });

        const userIdString = data.id?.toString();
        if (userIdString) {
          await this.userAccessCacheService.invalidateAll(userIdString);
        }
      }
    }

    return serializeSingle(
      request,
      UserSerializer,
      await this.withLiveFavoriteWorkflowIds(data, organizationId),
    );
  }

  @AnyMemberWrite()
  @Post('me/deletion-request')
  @HttpCode(202)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async requestAccountDeletion(@CurrentUser() user: User) {
    if (user.isApiKey || user.apiKeyId || user.mcpAccessMode || !user.userId)
      throw new ForbiddenException();
    return this.usersService.requestAccountDeletion(user.userId);
  }

  @AnyMemberWrite()
  @Post('me/avatar')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getAvatarUploadUrl(
    @CurrentUser() user: User,
    @Body() body: CreateAvatarUploadDto,
  ) {
    const key = `${user.organizationId}/${user.userId ?? user.id}-${Date.now()}`;

    const { uploadUrl, publicUrl, s3Key } =
      await this.filesClientService.getPresignedUploadUrl(
        key,
        'avatars',
        body.contentType,
      );

    return { publicUrl, s3Key, uploadUrl };
  }

  @AnyMemberWrite()
  @Patch('me')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async updateMe(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() updateUserDto: UpdateUserDto,
  ) {
    // Fields the request left out still arrive as own `undefined` properties.
    const hasSelectedBrandPatch = updateUserDto.selectedBrandId !== undefined;
    const { selectedBrandId, ...userPatchDto } = updateUserDto;

    // Completing onboarding is a cascade, not a plain field write: it records
    // the completion state and invalidates access caches so OnboardingGuard
    // sees the new state on the next request.
    if (userPatchDto.isOnboardingCompleted === true) {
      const completed = await this.completeOnboardingFunnel(request, user);
      return completed;
    }

    if (hasSelectedBrandPatch) {
      if (
        selectedBrandId !== null &&
        (typeof selectedBrandId !== 'string' || selectedBrandId.length === 0)
      ) {
        throw new BadRequestException(
          'selectedBrandId must be a brand id or null',
        );
      }

      await this.setBrandSelectionForUser(user, selectedBrandId);
    }

    const hasUserPatch = Object.values(userPatchDto).some(
      (value) => value !== undefined,
    );
    const data = hasUserPatch
      ? await this.usersService.patch(user.userId ?? user.id, userPatchDto)
      : await this.usersService.findOne({
          id: user.userId ?? user.id,
        });

    return data
      ? serializeSingle(
          request,
          UserSerializer,
          await this.withLiveFavoriteWorkflowIds(data, user.organizationId),
        )
      : returnNotFound(this.constructorName, user.userId ?? user.id);
  }

  /**
   * First-touch acquisition source, posted once by post-signup routing. The
   * service keeps the first record and ignores accounts past the window.
   */
  @ApiExcludeEndpoint()
  @Post('me/signup-attribution')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(204)
  @RateLimit({ limit: 10, scope: 'user', windowMs: 60_000 })
  async recordMeSignupAttribution(
    @CurrentUser() user: User,
    @Body() body: RecordSignupAttributionDto,
  ): Promise<void> {
    await this.usersService.recordSignupAttribution(
      user.userId ?? user.id,
      body,
    );
  }

  /**
   * First-asset unlock gate — persist the per-user "explore anyway" escape hatch.
   * Invalidates the access caches so the next `/auth/bootstrap` reflects the new
   * `hasDismissedAssetGate` immediately (the payload is Redis-cached ~30s), which
   * is what lets the client clear the locked nav/overlay without a stale window.
   */
  @AnyMemberWrite()
  @ApiExcludeEndpoint()
  @Patch('me/asset-gate')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async updateMeAssetGate(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() updateAssetGateDto: UpdateAssetGateDto,
  ) {
    const data = await this.usersService.patch(user.userId ?? user.id, {
      hasDismissedAssetGate: updateAssetGateDto.hasDismissedAssetGate,
    } as Partial<UpdateUserDto>);

    await this.userAccessCacheService.invalidateAll(user.userId ?? user.id);

    return data
      ? serializeSingle(request, UserSerializer, data)
      : returnNotFound(this.constructorName, user.userId ?? user.id);
  }

  private async completeOnboardingFunnel(request: Request, user: User) {
    const dbUserId = await this.userOnboardingCompletionService.complete(user);

    const completed = await this.usersService.findOne({
      id: dbUserId,
    });

    return completed
      ? serializeSingle(request, UserSerializer, completed)
      : returnNotFound(this.constructorName, user.userId ?? user.id);
  }

  @Get(':userId/onboarding')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getOnboardingStatus(
    @Req() request: Request,
    @CurrentUser() currentUser: User,
    @Param('userId') userId: string,
  ) {
    if (!this.canAccessUser(userId, currentUser)) {
      return returnNotFound(this.constructorName, userId);
    }

    const data = await this.usersService.findOne({
      id: userId,
    });

    if (!data) {
      return returnNotFound(this.constructorName, userId);
    }

    return serializeSingle(request, UserSerializer, data);
  }

  @AnyMemberWrite()
  @Patch(':userId/onboarding')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async updateOnboardingStatus(
    @Req() request: Request,
    @CurrentUser() currentUser: User,
    @Param('userId') userId: string,
    @Body() updateOnboardingDto: UpdateUserOnboardingDto,
  ) {
    if (!this.canAccessUser(userId, currentUser)) {
      return returnNotFound(this.constructorName, userId);
    }

    const existingUser = await this.usersService.findOneSelect(
      { id: userId },
      { id: true, onboardingStartedAt: true },
    );

    if (!existingUser) {
      return returnNotFound(this.constructorName, userId);
    }

    const patchPayload: Record<string, unknown> = {
      ...updateOnboardingDto,
    };

    const hasOnboardingSignal =
      updateOnboardingDto.onboardingType !== undefined ||
      updateOnboardingDto.onboardingStepsCompleted !== undefined ||
      updateOnboardingDto.isOnboardingCompleted !== undefined;

    if (!existingUser.onboardingStartedAt && hasOnboardingSignal) {
      patchPayload.onboardingStartedAt = new Date();
    }

    if (
      updateOnboardingDto.isOnboardingCompleted &&
      !updateOnboardingDto.onboardingCompletedAt
    ) {
      patchPayload.onboardingCompletedAt = new Date();
    }

    const data = await this.usersService.patch(
      userId,
      patchPayload as Partial<UpdateUserDto>,
    );

    const existingUserId = existingUser.id?.toString();
    if (existingUserId) {
      await this.userAccessCacheService.invalidateAll(existingUserId);
    }

    return data
      ? serializeSingle(request, UserSerializer, data)
      : returnNotFound(this.constructorName, userId);
  }

  @Patch(':userId/profile')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @SetMetadata('roles', ['superadmin'])
  async updateAdminProfile(
    @Req() request: Request,
    @CurrentUser() currentUser: User,
    @Param('userId') userId: string,
    @Body() profile: AdminUpdateUserProfileDto,
  ) {
    if (!getIsSuperAdmin(currentUser, request)) throw new ForbiddenException();
    const existing = await this.usersService.findOneSelect(
      { id: userId, isDeleted: false },
      { id: true },
    );
    if (!existing) return returnNotFound(this.constructorName, userId);
    await this.usersService.updateAdminProfile(userId, profile);
    await this.userAccessCacheService.invalidateAll(userId);
    return this.findOne(request, userId);
  }

  @Post(':userId/onboarding/reset')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(200)
  @SetMetadata('roles', ['superadmin'])
  async resetOnboarding(
    @Req() request: Request,
    @CurrentUser() currentUser: User,
    @Param('userId') userId: string,
  ) {
    if (!getIsSuperAdmin(currentUser, request)) throw new ForbiddenException();
    const existing = await this.usersService.findOneSelect(
      { id: userId, isDeleted: false },
      { id: true },
    );
    if (!existing) return returnNotFound(this.constructorName, userId);
    await this.usersService.resetOnboarding(userId);
    await this.userAccessCacheService.invalidateAll(userId);
    return this.findOne(request, userId);
  }

  @Get(':userId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @SetMetadata('roles', ['superadmin'])
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOne(@Req() request: Request, @Param('userId') userId: string) {
    const data = await this.usersService.findOne(
      { id: userId, isDeleted: false },
      USER_DETAIL_POPULATE,
    );
    return data
      ? serializeSingle(request, UserSerializer, data)
      : returnNotFound(this.constructorName, userId);
  }
}
