import { isYoutubeHiddenFrom } from '@api/action-origin/youtube-app-only.policy';
import {
  invalidateRedisSnapshot,
  storeRedisSnapshot,
} from '@api/common/services/redis-cache-snapshot.helper';
import type { MemberRole } from '@genfeedai/contracts';
import type {
  IBrand,
  IFleetCapabilities,
  IOrganizationSetting,
  IUser,
} from '@genfeedai/contracts/interfaces';
import type { IStreakSummary } from '@genfeedai/contracts/types';
import { LoggerService } from '@libs/logger/logger.service';
import { RedisService } from '@libs/redis/redis.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

interface AccessBootstrapStatePayload {
  userId: string;
  organizationId: string;
  memberRole: MemberRole | null;
  brandId: string;
  isSuperAdmin: boolean;
  isOnboardingCompleted: boolean;
  subscriptionStatus: string;
  subscriptionTier: string;
  hasEverHadCredits: boolean;
  creditsBalance: number;
  /**
   * The balance pays for one standard image on the organization's default
   * image model (`DefaultGenerationAffordabilityService`). Always true without
   * organization billing; absent when no organization is in scope.
   */
  canAffordDefaultGeneration?: boolean;
  /**
   * The organization never paid (`readIsNeverPaid`): it may run the onboarding
   * but holds no credits and cannot publish until its first payment. Absent
   * when no organization is in scope.
   */
  isNeverPaid?: boolean;
  /**
   * Below this balance the organization is "running low"
   * (`LowCreditThresholdService`: one default image for a never-paid
   * organization, 10% of the latest paid grant, never below one
   * image, for a paying one). Null when no low-balance warning applies.
   */
  lowCreditThreshold?: number | null;
  // First-asset unlock gate flags surfaced to the client without an extra request.
  hasGeneratedFirstAsset: boolean;
  hasDismissedAssetGate: boolean;
}

export interface AccessBootstrapCachePayload {
  access: AccessBootstrapStatePayload;
  brands: IBrand[];
  currentUser: IUser | null;
  fleetCapabilities: IFleetCapabilities | null;
  settings: IOrganizationSetting | null;
  streak: IStreakSummary | null;
}

const ACCESS_BOOTSTRAP_PREFIX = 'access-bootstrap';
const ACCESS_BOOTSTRAP_TTL_SECONDS = 30;
const ACCESS_BOOTSTRAP_KEYS_SET_TTL_SECONDS = 3_600;

/**
 * The app's brands list YouTube channels that an outside caller never gets, so
 * the two are stored apart. Every invalidation still reaches both.
 */
function buildAccessBootstrapKey(userId: string, organizationId: string) {
  const prefix = isYoutubeHiddenFrom()
    ? `${ACCESS_BOOTSTRAP_PREFIX}:without-youtube`
    : ACCESS_BOOTSTRAP_PREFIX;
  return `${prefix}:${userId}:${organizationId}`;
}

function buildAccessBootstrapKeysSetKey(userId: string) {
  return `${ACCESS_BOOTSTRAP_PREFIX}:keys:${userId}`;
}

function buildAccessBootstrapOrganizationKeysSetKey(organizationId: string) {
  return `${ACCESS_BOOTSTRAP_PREFIX}:org-keys:${organizationId}`;
}

@Traced()
@Injectable()
export class AccessBootstrapCacheService {
  private readonly context = { service: AccessBootstrapCacheService.name };

  constructor(
    private readonly redisService: RedisService,
    private readonly logger: LoggerService,
  ) {}

  async get(
    userId: string,
    organizationId: string,
  ): Promise<AccessBootstrapCachePayload | null> {
    const publisher = this.redisService.getPublisher();
    if (!publisher) {
      return null;
    }

    try {
      const cached = await publisher.get(
        buildAccessBootstrapKey(userId, organizationId),
      );

      if (!cached) {
        return null;
      }

      return JSON.parse(cached) as AccessBootstrapCachePayload;
    } catch (error: unknown) {
      this.logger.error(
        `Failed to read access bootstrap cache for user ${userId}`,
        error,
        this.context,
      );
      return null;
    }
  }

  async set(
    userId: string,
    organizationId: string,
    payload: AccessBootstrapCachePayload,
  ): Promise<void> {
    const publisher = this.redisService.getPublisher();
    if (!publisher) {
      return;
    }

    try {
      const cacheKey = buildAccessBootstrapKey(userId, organizationId);

      await storeRedisSnapshot(
        publisher,
        cacheKey,
        [
          buildAccessBootstrapKeysSetKey(userId),
          buildAccessBootstrapOrganizationKeysSetKey(organizationId),
        ],
        ACCESS_BOOTSTRAP_TTL_SECONDS,
        ACCESS_BOOTSTRAP_KEYS_SET_TTL_SECONDS,
        payload,
      );
    } catch (error: unknown) {
      this.logger.error(
        `Failed to write access bootstrap cache for user ${userId}`,
        error,
        this.context,
      );
    }
  }

  async invalidateForUser(userId: string): Promise<void> {
    const publisher = this.redisService.getPublisher();
    if (!publisher) {
      return;
    }

    try {
      const keysSetKey = buildAccessBootstrapKeysSetKey(userId);
      const invalidatedCount = await invalidateRedisSnapshot(
        publisher,
        keysSetKey,
      );

      this.logger.debug(
        `Invalidated ${invalidatedCount} access bootstrap key(s) for user ${userId}`,
        this.context,
      );
    } catch (error: unknown) {
      this.logger.error(
        `Failed to invalidate access bootstrap cache for user ${userId}`,
        error,
        this.context,
      );
    }
  }

  async invalidateForOrganization(organizationId: string): Promise<void> {
    const publisher = this.redisService.getPublisher();
    if (!publisher) {
      return;
    }

    try {
      const invalidatedCount = await invalidateRedisSnapshot(
        publisher,
        buildAccessBootstrapOrganizationKeysSetKey(organizationId),
      );

      this.logger.debug(
        `Invalidated ${invalidatedCount} access bootstrap key(s) for organization ${organizationId}`,
        this.context,
      );
    } catch (error: unknown) {
      this.logger.error(
        `Failed to invalidate access bootstrap cache for organization ${organizationId}`,
        error,
        this.context,
      );
    }
  }
}
