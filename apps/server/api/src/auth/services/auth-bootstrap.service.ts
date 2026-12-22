import { isYoutubeHiddenFrom } from '@api/action-origin/youtube-app-only.policy';
import type { BrandDocument } from '@api/collections/brands/schemas/brand.schema';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { selectCurrentBootstrapBrands } from '@api/collections/brands/utils/bootstrap-brand-reuse.util';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { toPublicOrganizationSettings } from '@api/collections/organization-settings/utils/to-public-organization-settings.util';
import { StreaksService } from '@api/collections/streaks/services/streaks.service';
import { UsersService } from '@api/collections/users/services/users.service';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import {
  type AccessBootstrapCachePayload,
  AccessBootstrapCacheService,
} from '@api/common/services/access-bootstrap-cache.service';
import {
  getIsSuperAdmin,
  getStripeSubscriptionStatus,
  getSubscriptionTier,
} from '@api/helpers/utils/auth/auth.util';
import { LowCreditThresholdService } from '@api/services/low-credit-threshold/low-credit-threshold.service';
import { DefaultGenerationAffordabilityService } from '@api/services/router/default-generation-affordability.service';
import {
  ReviewInboxSummary,
  TurboRunService,
} from '@api/services/turbo-run/turbo-run.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { PopulateBuilder } from '@api/shared/utils/populate/populate.util';
import { isCloudDeployment } from '@genfeedai/config';
import { MemberRole } from '@genfeedai/contracts';
import type { IAnalytics, IBrand } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import {
  BrandGuardedMap,
  mayShareCache,
} from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';
import { toPlainJson } from '@serializers/helpers/plain-json.helper';

export interface AuthBootstrapRequest extends RequestWithContext {}

export interface OverviewBootstrapPayload {
  analytics: Partial<IAnalytics>;
  reviewInbox: ReviewInboxSummary;
  timeSeries: unknown[];
}

function getBrandId(record: { id?: unknown } | null | undefined): string {
  return typeof record?.id === 'string' ? record.id : '';
}

/** Brand the client page is scoped to (`?brandId=`), when it sent a plain one. */
function getRequestedBrandId(request: AuthBootstrapRequest): string {
  const requested = request.query?.brandId;
  return typeof requested === 'string' ? requested.trim() : '';
}

type BootstrapBaseData = Pick<
  AccessBootstrapCachePayload,
  'access' | 'brands' | 'currentUser' | 'settings'
> & {
  cachedPayload?: AccessBootstrapCachePayload;
};

type OverviewBootstrapCacheEntry = {
  expiresAt: number;
  payload: OverviewBootstrapPayload;
};

type BootstrapMemberWithRole = Prisma.MemberGetPayload<{
  include: { role: true };
}>;

const OVERVIEW_BOOTSTRAP_CACHE_TTL_MS = 10_000;
const OVERVIEW_BOOTSTRAP_CACHE_MAX_ENTRIES = 100;

@Traced()
@Injectable()
export class AuthBootstrapService {
  private readonly overviewBootstrapCache = new BrandGuardedMap<
    string,
    OverviewBootstrapCacheEntry
  >();

  constructor(
    private readonly accessBootstrapCacheService: AccessBootstrapCacheService,
    private readonly brandsService: BrandsService,
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly turboRunService: TurboRunService,
    private readonly membersService: MembersService,
    private readonly organizationSettingsService: OrganizationSettingsService,
    private readonly streaksService: StreaksService,
    private readonly usersService: UsersService,
    private readonly defaultGenerationAffordability: DefaultGenerationAffordabilityService,
    private readonly lowCreditThresholdService: LowCreditThresholdService,
    private readonly prisma: PrismaService,
  ) {}

  private getOverviewBootstrapCacheKey(
    access: AccessBootstrapCachePayload['access'],
  ): string {
    return [
      access.organizationId,
      access.brandId || 'no-brand',
      access.userId || 'no-user',
    ].join(':');
  }

  private getOverviewBootstrapRequestCacheKey(
    request: AuthBootstrapRequest,
  ): string | null {
    const user = request.user;
    const organizationId =
      request.context?.organizationId ?? user?.organizationId ?? '';

    if (!organizationId) {
      return null;
    }

    const brandId =
      getRequestedBrandId(request) ||
      (request.context?.brandId ?? user?.brandId ?? '');
    const userId = request.context?.userId ?? user?.userId ?? user?.id ?? '';

    // The app's overview may hold YouTube data an outside caller never gets.
    return [
      organizationId,
      brandId || 'no-brand',
      userId || 'no-user',
      ...(isYoutubeHiddenFrom() ? ['without-youtube'] : []),
    ].join(':');
  }

  private getCachedOverviewBootstrap(
    key: string,
  ): OverviewBootstrapPayload | null {
    const cached = this.overviewBootstrapCache.get(key);
    if (!cached) {
      return null;
    }

    if (cached.expiresAt <= Date.now()) {
      this.overviewBootstrapCache.delete(key);
      return null;
    }

    return cached.payload;
  }

  private setCachedOverviewBootstrap(
    key: string,
    payload: OverviewBootstrapPayload,
  ): void {
    if (
      this.overviewBootstrapCache.size >= OVERVIEW_BOOTSTRAP_CACHE_MAX_ENTRIES
    ) {
      const firstKey = this.overviewBootstrapCache.keys().next().value;
      if (firstKey) {
        this.overviewBootstrapCache.delete(firstKey);
      }
    }

    this.overviewBootstrapCache.set(key, {
      expiresAt: Date.now() + OVERVIEW_BOOTSTRAP_CACHE_TTL_MS,
      payload,
    });
  }

  /** Self-hosted installs have one operator who sees every brand. */
  private async getSelfHostedBrands(
    organizationId: string,
    userId: string,
    isSuperAdmin: boolean,
  ) {
    if (!isSuperAdmin) {
      await this.membersService.findOne({
        organizationId: organizationId,
        userId: userId,
      });
    }

    return await this.brandsService.findForOrganization(organizationId, {
      brandIds: undefined,
      includeCredentials: true,
    });
  }

  private async resolveMemberRole(
    organizationId: string,
    userId: string,
  ): Promise<MemberRole | null> {
    const member = (await this.membersService.findOne(
      { isActive: true, isDeleted: false, organizationId, userId },
      [PopulateBuilder.withFields('role', ['id', 'key', 'label'])],
    )) as BootstrapMemberWithRole | null;
    return (
      Object.values(MemberRole).find((role) => role === member?.role?.key) ??
      null
    );
  }

  private serializeRecord<T>(value: T | null | undefined): T | null {
    if (value == null) {
      return null;
    }

    const recordWithToObject = value as T & {
      toObject?: () => unknown;
    };
    const serializableValue =
      typeof recordWithToObject.toObject === 'function'
        ? recordWithToObject.toObject()
        : value;

    return toPlainJson(serializableValue) as T;
  }

  private loadCloudBrands(organizationId: string, brandIds?: string[]) {
    return this.brandsService.findForOrganization(organizationId, {
      brandIds,
      includeCredentials: true,
    });
  }

  /**
   * Cloud brands for a warm cache: the cached rows while every brand in the
   * live scope is unchanged, the full rows otherwise. Kit assets are
   * re-attached live because uploading one does not write the brand row.
   */
  private async loadCachedCloudBrands(
    organizationId: string,
    cached: readonly IBrand[],
    brandIds?: string[],
  ): Promise<BrandDocument[]> {
    const current = await selectCurrentBootstrapBrands(
      this.prisma,
      organizationId,
      cached,
      brandIds,
    );
    return current
      ? this.brandsService.attachBrandKitAssetRelations(
          current as unknown as BrandDocument[],
          organizationId,
        )
      : this.loadCloudBrands(organizationId, brandIds);
  }

  private async resolveBootstrapBase(
    request: AuthBootstrapRequest,
  ): Promise<BootstrapBaseData> {
    const user = request.user;
    const requestContext = request.context;
    const userId = requestContext?.userId ?? user?.userId ?? user?.id ?? '';
    const organizationId =
      requestContext?.organizationId ?? user?.organizationId ?? '';
    const brandId = requestContext?.brandId ?? user?.brandId ?? '';
    const subscriptionStatus =
      requestContext?.stripeSubscriptionStatus ??
      (user ? getStripeSubscriptionStatus(user, request) : '');
    const subscriptionTier =
      requestContext?.subscriptionTier ??
      (user ? getSubscriptionTier(user, request) : '');

    const cloudActor = {
      userId,
      organizationId,
      isApiKey: user?.isApiKey,
      apiKeyId: user?.apiKeyId,
      scopes: user?.scopes,
    };
    const liveCloudAccess =
      isCloudDeployment() && userId && organizationId
        ? await this.brandsService.brandAccessService.resolve(cloudActor)
        : null;
    if (userId && organizationId) {
      // The entry is the user's, shared with their brand-limited keys.
      const cached = mayShareCache()
        ? await this.accessBootstrapCacheService.get(userId, organizationId)
        : null;
      // A payload cached before `isNeverPaid` existed lacks it: rebuild it, or
      // onboarding would read a never-paid organization as paid.
      if (cached && typeof cached.access.isNeverPaid === 'boolean') {
        // The cache is shared by every actor of this user, so cloud serves
        // cached brand rows only as far as the live access scope reaches.
        const liveCloudBrands = liveCloudAccess
          ? await this.loadCachedCloudBrands(
              organizationId,
              cached.brands,
              liveCloudAccess.brandIds,
            )
          : null;
        // The cache is keyed by user, but super-admin depends on the client IP.
        const cachedForRequest: AccessBootstrapCachePayload = {
          ...cached,
          ...(liveCloudBrands
            ? { brands: toPlainJson(liveCloudBrands) as unknown as IBrand[] }
            : {}),
          access: {
            ...cached.access,
            ...(liveCloudBrands
              ? {
                  brandId: liveCloudBrands.some(
                    (brand) => getBrandId(brand) === brandId,
                  )
                    ? brandId
                    : getBrandId(liveCloudBrands[0]),
                  memberRole: liveCloudAccess?.role ?? null,
                }
              : {}),
            isSuperAdmin: user ? getIsSuperAdmin(user, request) : false,
          },
        };
        return {
          access: cachedForRequest.access,
          brands: cachedForRequest.brands,
          cachedPayload: cachedForRequest,
          currentUser: cachedForRequest.currentUser,
          settings: cachedForRequest.settings,
        };
      }
    }

    const hasValidUserId = Boolean(userId);
    const hasValidOrganizationId = Boolean(organizationId);
    const isSuperAdmin = user ? getIsSuperAdmin(user, request) : false;

    const [dbUser, organizationSettings, creditsBalance, brands, memberRole] =
      await Promise.all([
        hasValidUserId
          ? this.usersService.findOne(
              {
                id: userId,
              },
              [{ path: 'settings' }],
            )
          : null,
        hasValidOrganizationId
          ? this.organizationSettingsService.findOne(
              { organizationId: organizationId },
              [],
              { includePaidHint: true },
            )
          : null,
        organizationId
          ? this.creditsUtilsService.getOrganizationCreditsBalance(
              organizationId,
            )
          : 0,
        hasValidUserId && hasValidOrganizationId
          ? liveCloudAccess
            ? this.loadCloudBrands(organizationId, liveCloudAccess.brandIds)
            : this.getSelfHostedBrands(organizationId, userId, isSuperAdmin)
          : [],
        hasValidUserId && hasValidOrganizationId
          ? liveCloudAccess
            ? liveCloudAccess.role
            : this.resolveMemberRole(organizationId, userId)
          : null,
      ]);

    const matchedBrand = brands.find(
      (candidate) => getBrandId(candidate) === brandId,
    );
    const resolvedBrandId = brandId
      ? getBrandId(matchedBrand) ||
        getBrandId(brands[0]) ||
        (isCloudDeployment() ? '' : brandId)
      : '';
    const settingsRecord = this.serializeRecord(organizationSettings);

    return {
      access: {
        brandId: resolvedBrandId,
        creditsBalance,
        hasDismissedAssetGate: dbUser?.hasDismissedAssetGate === true,
        hasEverHadCredits: organizationSettings?.hasEverHadCredits === true,
        hasGeneratedFirstAsset:
          organizationSettings?.hasGeneratedFirstAsset === true,
        isOnboardingCompleted: dbUser?.isOnboardingCompleted === true,
        isSuperAdmin,
        memberRole,
        organizationId,
        subscriptionStatus,
        subscriptionTier:
          organizationSettings?.subscriptionTier ?? subscriptionTier,
        userId,
      },
      brands: toPlainJson(brands) as unknown as IBrand[],
      currentUser: this.serializeRecord(
        dbUser,
      ) as AccessBootstrapCachePayload['currentUser'],
      settings: (settingsRecord &&
        toPublicOrganizationSettings(
          settingsRecord,
        )) as AccessBootstrapCachePayload['settings'],
    };
  }

  async getBootstrap(
    request: AuthBootstrapRequest,
  ): Promise<AccessBootstrapCachePayload> {
    // Streak only needs ids already on the request — fetch it in parallel with
    // the base bootstrap resolve so a cold miss is one network hop, not two.
    const user = request.user;
    const requestUserId =
      request.context?.userId ?? user?.userId ?? user?.id ?? '';
    const requestOrganizationId =
      request.context?.organizationId ?? user?.organizationId ?? '';

    const [base, streak] = await Promise.all([
      this.resolveBootstrapBase(request),
      requestUserId && requestOrganizationId
        ? this.streaksService.getStreakSummary(
            requestUserId,
            requestOrganizationId,
          )
        : Promise.resolve(null),
    ]);

    const userId = base.access.userId;
    const organizationId = base.access.organizationId;

    if (base.cachedPayload) {
      return {
        ...base.cachedPayload,
        fleetCapabilities: null,
      };
    }

    // Only the shell bootstrap carries the paywall signals; the overview
    // bootstrap shares `resolveBootstrapBase` and never prices a model.
    const access = organizationId
      ? await this.withPaywallSignals(base, organizationId)
      : base.access;

    const payload: AccessBootstrapCachePayload = {
      access,
      brands: base.brands,
      currentUser: base.currentUser,
      fleetCapabilities: null,
      settings: base.settings,
      streak,
    };

    if (userId && organizationId && mayShareCache()) {
      await this.accessBootstrapCacheService.set(
        userId,
        organizationId,
        payload,
      );
    }

    return payload;
  }

  private async withPaywallSignals(
    base: BootstrapBaseData,
    organizationId: string,
  ): Promise<AccessBootstrapCachePayload['access']> {
    const [canAffordDefaultGeneration, lowCredits] = await Promise.all([
      this.defaultGenerationAffordability.canAffordDefaultGeneration({
        balance: base.access.creditsBalance,
        organizationDefaultImageModel: base.settings?.defaultImageModel,
        organizationId,
      }),
      this.lowCreditThresholdService.resolve(organizationId),
    ]);
    return {
      ...base.access,
      canAffordDefaultGeneration,
      isNeverPaid: lowCredits.isNeverPaid,
      lowCreditThreshold: lowCredits.threshold,
    };
  }

  async getOverviewBootstrap(
    request: AuthBootstrapRequest,
  ): Promise<OverviewBootstrapPayload> {
    const requestCacheKey = this.getOverviewBootstrapRequestCacheKey(request);
    if (requestCacheKey && !isCloudDeployment()) {
      const cached = this.getCachedOverviewBootstrap(requestCacheKey);
      if (cached) {
        return cached;
      }
    }

    const bootstrap = await this.resolveBootstrapBase(request);
    const organizationId = bootstrap.access.organizationId;
    // Brand pages scope the overview to the brand in the URL, not the user's
    // stored active brand. Only a brand the viewer can access is honoured.
    const requestedBrandId = getRequestedBrandId(request);
    const brandId =
      (requestedBrandId &&
      bootstrap.brands.some((brand) => getBrandId(brand) === requestedBrandId)
        ? requestedBrandId
        : bootstrap.access.brandId) || undefined;

    if (
      !organizationId ||
      typeof organizationId !== 'string' ||
      (isCloudDeployment() && !brandId)
    ) {
      return {
        analytics: {},
        reviewInbox: {
          approvedCount: 0,
          changesRequestedCount: 0,
          pendingCount: 0,
          readyCount: 0,
          recentItems: [],
          rejectedCount: 0,
        },
        timeSeries: [],
      };
    }

    const cacheKey =
      requestCacheKey ??
      this.getOverviewBootstrapCacheKey({
        ...bootstrap.access,
        brandId: brandId ?? bootstrap.access.brandId,
      });
    const cached = this.getCachedOverviewBootstrap(cacheKey);
    if (cached && !isCloudDeployment()) {
      return cached;
    }

    const reviewInbox = await this.turboRunService.getReviewInboxSummary(
      organizationId,
      brandId || undefined,
      5,
    );

    const payload: OverviewBootstrapPayload = {
      analytics: {},
      reviewInbox: toPlainJson(reviewInbox),
      timeSeries: [],
    };

    this.setCachedOverviewBootstrap(cacheKey, payload);
    const resolvedCacheKey = this.getOverviewBootstrapCacheKey({
      ...bootstrap.access,
      brandId: brandId ?? bootstrap.access.brandId,
    });
    if (resolvedCacheKey !== cacheKey) {
      this.setCachedOverviewBootstrap(resolvedCacheKey, payload);
    }

    return payload;
  }
}
