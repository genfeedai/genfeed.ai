import { randomBytes } from 'node:crypto';
import type { BanUserDto } from '@api/collections/users/dto/ban-user.dto';
import { UserAccessCacheService } from '@api/common/services/user-access-cache.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  PlatformRole,
  SubscriptionStatus,
  toPrismaSubscriptionStatus,
} from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A user holds a handful of subscriptions; this only caps a runaway read. */
const MAX_SUBSCRIPTIONS_PER_USER = 50;

const LIVE_SUBSCRIPTION_STATUSES = [
  SubscriptionStatus.ACTIVE,
  SubscriptionStatus.TRIALING,
].map((status) => toPrismaSubscriptionStatus(status));

export interface ChurnResult {
  /** Subscriptions set to end at the close of the paid period. */
  cancelledSubscriptions: number;
  /**
   * Stripe ids of the subscriptions Stripe refused to cancel. They still bill,
   * so the admin must end them in Stripe.
   */
  failedSubscriptions: string[];
}

interface PaidSubscriptionJob {
  kind: 'organization' | 'personal';
  row: { id: string; stripeSubscriptionId: string };
}

/**
 * Admin handling of users who left or who abuse the platform. Both states
 * reuse columns that already exist: a ban is `users.banned` (the Better Auth
 * admin plugin's field), a churned user is one whose lifecycle email
 * preference is unsubscribed. Nothing is deleted, so either can be reversed.
 */
@Traced()
@Injectable()
export class UserStandingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly userAccessCacheService: UserAccessCacheService,
    private readonly logger: LoggerService,
    @Optional() private readonly stripeService?: StripeService,
  ) {}

  /**
   * Bans the user, signs them out everywhere and revokes every API key and
   * MCP connection they hold. A platform superadmin cannot be banned, so the
   * operator can never lock themselves out.
   */
  async ban(userId: string, dto: BanUserDto, actorUserId: string) {
    if (userId === actorUserId) {
      throw new BadRequestException('You cannot ban yourself.');
    }
    const target = await this.findLiveUser(userId);
    if (target.platformRole === PlatformRole.SUPERADMIN) {
      throw new BadRequestException('A superadmin cannot be banned.');
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.user.update({
        data: {
          banExpires: dto.days
            ? new Date(now.getTime() + dto.days * DAY_MS)
            : null,
          banned: true,
          banReason: dto.reason.trim(),
        },
        where: { id: userId },
      }),
      // sql-risk-audit: ignore bulk-write-tenant-review -- sessions are keyed by user, not organization; a ban signs the user out everywhere.
      this.prisma.session.deleteMany({ where: { userId } }),
      // sql-risk-audit: ignore bulk-write-tenant-review -- API keys are revoked for the banned user across every organization they belong to.
      // tenant-scope-ignore: a banned user's keys are revoked across every organization they belong to.
      this.prisma.apiKey.updateMany({
        data: { isRevoked: true, revokedAt: now },
        where: { isRevoked: false, userId },
      }),
    ]);
    await this.userAccessCacheService.invalidateAll(userId);
  }

  async unban(userId: string): Promise<void> {
    await this.findLiveUser(userId);
    await this.prisma.user.update({
      data: { banExpires: null, banned: false, banReason: null },
      where: { id: userId },
    });
    await this.userAccessCacheService.invalidateAll(userId);
  }

  /**
   * Marks the user churned: they stop receiving lifecycle and marketing email
   * and any paid subscription ends at the close of the current period. The
   * account and its data stay. When a subscription must end but Stripe is not
   * configured, nothing changes and the call fails, so a user is never
   * reported churned while still being billed.
   */
  async markChurned(userId: string): Promise<ChurnResult> {
    await this.findLiveUser(userId);
    const jobs = await this.findPaidSubscriptions(userId);
    if (jobs.length > 0 && !this.stripeService) {
      this.logger.error('UserStandingService markChurned without Stripe', {
        subscriptions: jobs.length,
        userId,
      });
      throw new ServiceUnavailableException(
        'Stripe is not available, so this user has not been marked churned and their subscriptions still bill.',
      );
    }
    const now = new Date();
    await this.prisma.lifecycleEmailPreference.upsert({
      create: {
        marketingUnsubscribedAt: now,
        unsubscribeToken: randomBytes(32).toString('base64url'),
        userId,
      },
      update: { marketingUnsubscribedAt: now },
      where: { userId },
    });
    const result = await this.cancelPaidSubscriptions(userId, jobs);
    await this.userAccessCacheService.invalidateAll(userId);
    return result;
  }

  /** Clears the unsubscribe. A subscription that was set to end stays so. */
  async reopen(userId: string): Promise<void> {
    await this.findLiveUser(userId);
    // sql-risk-audit: ignore bulk-write-tenant-review -- LifecycleEmailPreference.userId is unique and has no organization column, so this clears one row.
    await this.prisma.lifecycleEmailPreference.updateMany({
      data: { marketingUnsubscribedAt: null },
      where: { userId },
    });
    await this.userAccessCacheService.invalidateAll(userId);
  }

  private async findLiveUser(userId: string) {
    const user = await this.prisma.user.findFirst({
      select: { id: true, platformRole: true },
      where: { id: userId, isDeleted: false },
    });
    if (!user) {
      throw new NotFoundException('User', userId);
    }
    return user;
  }

  private async findPaidSubscriptions(
    userId: string,
  ): Promise<PaidSubscriptionJob[]> {
    const [organizationRows, personalRows] = await Promise.all([
      // tenant-scope-ignore: an admin ending a churned user's own subscriptions across every organization they pay for.
      this.prisma.subscription.findMany({
        select: { id: true, stripeSubscriptionId: true },
        where: {
          cancelAtPeriodEnd: false,
          isDeleted: false,
          status: { in: LIVE_SUBSCRIPTION_STATUSES },
          stripeSubscriptionId: { not: null },
          userId,
        },
        take: MAX_SUBSCRIPTIONS_PER_USER,
      }),
      this.prisma.userSubscription.findMany({
        select: { id: true, stripeSubscriptionId: true },
        where: {
          cancelAtPeriodEnd: false,
          isDeleted: false,
          status: { in: LIVE_SUBSCRIPTION_STATUSES },
          stripeSubscriptionId: { not: null },
          userId,
        },
        take: MAX_SUBSCRIPTIONS_PER_USER,
      }),
    ]);

    const jobs: PaidSubscriptionJob[] = [];
    for (const [kind, rows] of [
      ['organization', organizationRows],
      ['personal', personalRows],
    ] as const) {
      for (const row of rows) {
        if (row.stripeSubscriptionId) {
          jobs.push({
            kind,
            row: { id: row.id, stripeSubscriptionId: row.stripeSubscriptionId },
          });
        }
      }
    }
    return jobs;
  }

  private async cancelPaidSubscriptions(
    userId: string,
    jobs: PaidSubscriptionJob[],
  ): Promise<ChurnResult> {
    const result: ChurnResult = {
      cancelledSubscriptions: 0,
      failedSubscriptions: [],
    };
    const stripeService = this.stripeService;
    if (!stripeService) {
      return result;
    }
    for (const { kind, row } of jobs) {
      try {
        await stripeService.cancelSubscription(row.stripeSubscriptionId, true);
        if (kind === 'organization') {
          // sql-risk-audit: ignore bulk-write-tenant-review -- `where` pins the primary key of a row this admin action just read.
          // tenant-scope-ignore: the row was read by primary key in this same admin action, across organizations by design.
          await this.prisma.subscription.updateMany({
            data: { cancelAtPeriodEnd: true },
            where: { id: row.id, userId },
          });
        } else {
          // sql-risk-audit: ignore bulk-write-tenant-review -- UserSubscription has no organization column; `where` pins the primary key and the owning user.
          await this.prisma.userSubscription.updateMany({
            data: { cancelAtPeriodEnd: true },
            where: { id: row.id, userId },
          });
        }
        result.cancelledSubscriptions += 1;
      } catch (error: unknown) {
        this.logger.error(
          'UserStandingService cancelPaidSubscriptions failed',
          {
            error,
            subscriptionId: row.id,
          },
        );
        result.failedSubscriptions.push(row.stripeSubscriptionId);
      }
    }
    return result;
  }
}
