import {
  type CreatorSubscriptionRenewalTotals,
  CreatorSubscriptionsService,
} from '@api/collections/creator-payments/services/creator-subscriptions.service';
import { ReferralsService } from '@api/collections/referrals/services/referrals.service';
import { ProviderBalancesService } from '@api/endpoints/admin/economics/provider-balances.service';
import { CacheService } from '@api/services/cache/cache.service';
import {
  LifetimeDealService,
  type LifetimeGrantTotals,
} from '@api/services/lifetime-deal/lifetime-deal.service';
import {
  type UsageWeekResetTotals,
  UsageWeekService,
} from '@api/services/usage-week/usage-week.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Injectable } from '@nestjs/common';
import {
  CREATOR_SUBSCRIPTION_RENEWAL_LOCK_KEY,
  CREATOR_SUBSCRIPTION_RENEWAL_LOCK_TTL_SECONDS,
  CREATOR_SUBSCRIPTION_RENEWAL_PAGE_SIZE,
} from '@workers/crons/credits/creator-subscription-renewal.constants';
import {
  LIFETIME_DEAL_CREDIT_GRANT_LOCK_KEY,
  LIFETIME_DEAL_CREDIT_GRANT_LOCK_TTL_SECONDS,
  LIFETIME_DEAL_CREDIT_GRANT_PAGE_SIZE,
} from '@workers/crons/credits/lifetime-deal-credit-grant.constants';
import {
  USAGE_WEEK_RESET_LOCK_KEY,
  USAGE_WEEK_RESET_LOCK_TTL_SECONDS,
  USAGE_WEEK_RESET_PAGE_SIZE,
} from '@workers/crons/credits/usage-week-reset.constants';

/**
 * Platform-scheduled credit maintenance: referral rewards, paid creator
 * subscription renewals, lifetime-deal credit grants and weekly usage resets.
 */
@Injectable()
export class CronCreditsService {
  private readonly context = { service: CronCreditsService.name };

  constructor(
    private readonly referralsService: ReferralsService,
    private readonly cacheService: CacheService,
    private readonly logger: LoggerService,
    private readonly creatorSubscriptionsService: CreatorSubscriptionsService,
    private readonly lifetimeDealService: LifetimeDealService,
    private readonly usageWeekService: UsageWeekService,
    private readonly balances: ProviderBalancesService,
  ) {}

  checkProviderBalances() {
    return this.cacheService.withLock(
      'provider-balances:sweep',
      async () => {
        // Never serialize provider balances into a completed BullMQ job.
        await this.balances.readConfigured();
      },
      60,
    );
  }

  settleReferralRewards(): Promise<void> {
    return this.referralsService.settleDueRewards();
  }

  /**
   * Grants the monthly credits every lifetime-deal seat has fallen due for.
   * Each grant is keyed by seat and due date and each seat moves its own due
   * date, so a re-run changes nothing and a failing seat is retried next tick.
   * Returns null when another worker holds the sweep.
   */
  async grantLifetimeDealCredits(
    now: Date = new Date(),
  ): Promise<LifetimeGrantTotals | null> {
    const isAcquired = await this.cacheService.acquireLock(
      LIFETIME_DEAL_CREDIT_GRANT_LOCK_KEY,
      LIFETIME_DEAL_CREDIT_GRANT_LOCK_TTL_SECONDS,
    );
    if (!isAcquired) {
      return null;
    }
    try {
      const totals = await this.lifetimeDealService.grantAllDueCredits(
        now,
        LIFETIME_DEAL_CREDIT_GRANT_PAGE_SIZE,
      );
      if (totals.seats > 0) {
        this.logger.log('Lifetime deal credit sweep finished', {
          ...this.context,
          ...totals,
        });
      }
      return totals;
    } finally {
      await this.cacheService.releaseLock(LIFETIME_DEAL_CREDIT_GRANT_LOCK_KEY);
    }
  }

  /**
   * Starts the new usage week of every subscription whose last one is over.
   * Each reset is keyed by subscription and week, so a re-run changes nothing
   * and a failing subscription is retried next tick. Returns null when another
   * worker holds the sweep.
   */
  async resetWeeklyUsage(
    now: Date = new Date(),
  ): Promise<UsageWeekResetTotals | null> {
    const isAcquired = await this.cacheService.acquireLock(
      USAGE_WEEK_RESET_LOCK_KEY,
      USAGE_WEEK_RESET_LOCK_TTL_SECONDS,
    );
    if (!isAcquired) {
      return null;
    }
    try {
      const totals = await this.usageWeekService.resetAllDueWeeks(
        now,
        USAGE_WEEK_RESET_PAGE_SIZE,
      );
      if (totals.resets + totals.failed > 0) {
        this.logger.log('Weekly usage reset sweep finished', {
          ...this.context,
          ...totals,
        });
      }
      return totals;
    } finally {
      await this.cacheService.releaseLock(USAGE_WEEK_RESET_LOCK_KEY);
    }
  }

  /**
   * Charges every paid creator subscription whose period has ended, marks a
   * reader who cannot pay as past due, and ends cancelled or lapsed ones. One
   * creator organization at a time, inside its tenant context; each change is
   * fenced on the period it was read with, so a re-run changes nothing.
   * Returns null when another worker holds the sweep.
   */
  async renewCreatorSubscriptions(
    now: Date = new Date(),
  ): Promise<CreatorSubscriptionRenewalTotals | null> {
    const isAcquired = await this.cacheService.acquireLock(
      CREATOR_SUBSCRIPTION_RENEWAL_LOCK_KEY,
      CREATOR_SUBSCRIPTION_RENEWAL_LOCK_TTL_SECONDS,
    );
    if (!isAcquired) {
      return null;
    }
    const totals: CreatorSubscriptionRenewalTotals = {
      charged: 0,
      ended: 0,
      failed: 0,
      'past-due': 0,
      unchanged: 0,
    };
    try {
      let cursor: string | undefined;
      while (true) {
        const organizationIds =
          await this.creatorSubscriptionsService.findRenewalOrganizations(
            now,
            cursor,
            CREATOR_SUBSCRIPTION_RENEWAL_PAGE_SIZE,
          );
        for (const organizationId of organizationIds) {
          await this.creatorSubscriptionsService.renewOrganization(
            organizationId,
            now,
            totals,
          );
        }
        if (organizationIds.length < CREATOR_SUBSCRIPTION_RENEWAL_PAGE_SIZE) {
          break;
        }
        cursor = organizationIds[organizationIds.length - 1];
      }
      if (totals.charged + totals.ended + totals['past-due'] + totals.failed) {
        this.logger.log('Creator subscription renewals finished', {
          ...this.context,
          ...totals,
        });
      }
      return totals;
    } finally {
      await this.cacheService.releaseLock(
        CREATOR_SUBSCRIPTION_RENEWAL_LOCK_KEY,
      );
    }
  }
}
