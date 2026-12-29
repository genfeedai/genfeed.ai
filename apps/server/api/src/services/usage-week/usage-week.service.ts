import { readLastReset } from '@api/collections/credits/services/credit-reset-retention.util';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import {
  buildUsageWeekGrant,
  readUsageWeek,
  USAGE_WEEK_REFERENCE_TYPE,
  usageWeekReferenceId,
} from '@api/collections/credits/services/usage-week.util';
import { CreditResetSupersededException } from '@api/exceptions/business-logic.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SubscriptionPlan } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const UNIQUE_CONSTRAINT_ERROR_CODE = 'P2002';

const WEEKLY_SUBSCRIPTION_SELECT = {
  id: true,
  organizationId: true,
  plan: true,
  stripeSubscriptionId: true,
} satisfies Prisma.SubscriptionSelect;

type WeeklySubscription = Prisma.SubscriptionGetPayload<{
  select: typeof WEEKLY_SUBSCRIPTION_SELECT;
}>;

export interface UsageWeekResetTotals {
  failed: number;
  resets: number;
  subscriptions: number;
}

/**
 * Starts each new usage week of a subscription whose payment was granted one
 * week at a time. The organization's last reset says whether that is the case
 * and until when, so a period granted whole is never touched and a period
 * already split keeps receiving its weeks even if the feature flag is turned
 * off.
 */
@Traced()
@Injectable()
export class UsageWeekService {
  private readonly context = { service: UsageWeekService.name };

  constructor(
    private readonly prisma: PrismaService,
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly logger: LoggerService,
  ) {}

  /** One sweep over the paying subscriptions. A failing one is logged and retried next tick. */
  async resetAllDueWeeks(
    now: Date = new Date(),
    pageSize = 100,
  ): Promise<UsageWeekResetTotals> {
    const totals: UsageWeekResetTotals = {
      failed: 0,
      resets: 0,
      subscriptions: 0,
    };
    let cursor: string | undefined;
    while (true) {
      const subscriptions = await this.findPayingSubscriptions(
        now,
        cursor,
        pageSize,
      );
      for (const subscription of subscriptions) {
        totals.subscriptions += 1;
        try {
          if (await this.resetDueWeek(subscription, now)) {
            totals.resets += 1;
          }
        } catch (error: unknown) {
          totals.failed += 1;
          this.logger.error('Weekly usage reset failed', {
            ...this.context,
            error: error instanceof Error ? error.message : String(error),
            subscriptionId: subscription.id,
          });
        }
      }
      if (subscriptions.length < pageSize) {
        return totals;
      }
      cursor = subscriptions[subscriptions.length - 1]?.id;
    }
  }

  /**
   * Resets plan usage to the current week's share once the last granted week
   * is over. Weeks missed during an outage are not added up: unused weekly
   * usage does not carry over. Resolves to whether this call wrote the reset.
   */
  private async resetDueWeek(
    subscription: WeeklySubscription,
    now: Date,
  ): Promise<boolean> {
    const lastReset = await readLastReset(
      this.prisma,
      subscription.organizationId,
    );
    const marker = readUsageWeek(lastReset?.metadata);
    if (
      !lastReset ||
      !marker ||
      marker.stripeSubscriptionId !== subscription.stripeSubscriptionId ||
      marker.weekEndsAt > now ||
      marker.period.end <= now
    ) {
      return false;
    }

    const { credits, metadata, week } = buildUsageWeekGrant(marker, now);
    try {
      await this.creditsUtilsService.resetOrganizationCredits(
        subscription.organizationId,
        credits,
        subscription.plan ?? 'subscription',
        'Weekly usage reset',
        {
          metadata,
          referenceId: usageWeekReferenceId(
            marker.stripeSubscriptionId,
            week.startsAt,
          ),
          referenceType: USAGE_WEEK_REFERENCE_TYPE,
          replacesResetId: lastReset.id,
        },
      );
      return true;
    } catch (error: unknown) {
      const code = (error as { code?: unknown } | null)?.code;
      if (
        error instanceof CreditResetSupersededException ||
        code === UNIQUE_CONSTRAINT_ERROR_CODE
      ) {
        return false;
      }
      throw error;
    }
  }

  private async findPayingSubscriptions(
    now: Date,
    cursor: string | undefined,
    take: number,
  ): Promise<WeeklySubscription[]> {
    // sql-risk-audit: ignore unbounded-read -- Paged by `take` and an id cursor.
    // tenant-scope-ignore: a system sweep lists paying subscriptions across all organizations
    return await this.prisma.subscription.findMany({
      orderBy: { id: 'asc' },
      select: WEEKLY_SUBSCRIPTION_SELECT,
      take,
      where: {
        currentPeriodEnd: { gt: now },
        isDeleted: false,
        plan: { in: [SubscriptionPlan.MONTHLY, SubscriptionPlan.YEARLY] },
        status: { in: ['ACTIVE', 'TRIALING'] },
        stripeSubscriptionId: { not: null },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
    });
  }
}
