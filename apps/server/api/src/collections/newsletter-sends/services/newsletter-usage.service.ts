import { OrganizationPaidAccessService } from '@api/common/subscriptions/organization-paid-access.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { hasOrganizationBilling } from '@genfeedai/config';
import {
  NEWSLETTER_PLAN_LIMITS,
  type NewsletterPlanKey,
} from '@genfeedai/contracts/constants';
import type { INewsletterUsage } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import {
  getBrandLimit,
  runAcrossBrands,
} from '@libs/prisma/brand-limit.context';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Injectable } from '@nestjs/common';

// Only confirmed readers count toward the plan cap, so unconfirmed public
// sign-ups can never fill a list and lock its owner out.
const COUNTED_SUBSCRIBER_STATUSES = ['active'];

/**
 * Plan caps on subscribers and monthly sends. A Cloud runtime gate: only a
 * deployment that bills organizations applies them; self-hosted is unlimited.
 */
@Traced()
@Injectable()
export class NewsletterUsageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly paidAccess: OrganizationPaidAccessService,
  ) {}

  async getUsage(organizationId: string): Promise<INewsletterUsage> {
    const plan = await this.resolvePlan(organizationId);
    const [subscribers, emailsThisMonth] = await Promise.all([
      this.countSubscribers(organizationId),
      this.countEmailsThisMonth(organizationId),
    ]);
    const limits = plan === 'unlimited' ? null : NEWSLETTER_PLAN_LIMITS[plan];
    return {
      emailLimit: limits?.emailsPerMonth ?? null,
      emailsThisMonth,
      plan,
      subscriberLimit: limits?.subscribers ?? null,
      subscribers,
    };
  }

  /** Whether `incoming` more subscribers fit the plan cap. */
  async hasSubscriberCapacity(
    organizationId: string,
    incoming: number,
  ): Promise<boolean> {
    if (incoming <= 0) return true;
    // The plan covers every brand, also those the caller does not work in.
    const usage = await runAcrossBrands(() => this.getUsage(organizationId));
    return (
      usage.subscriberLimit === null ||
      usage.subscribers + incoming <= usage.subscriberLimit
    );
  }

  /** Refuse adding `incoming` subscribers past the plan cap. */
  async assertSubscriberCapacity(
    organizationId: string,
    incoming: number,
  ): Promise<void> {
    if (await this.hasSubscriberCapacity(organizationId, incoming)) return;
    const usage = await this.getUsage(organizationId);
    throw new ForbiddenException({
      code: 'NEWSLETTER_SUBSCRIBER_LIMIT',
      message: `Your plan allows ${usage.subscriberLimit} subscribers. Upgrade to add more.`,
    });
  }

  /**
   * Emails this month's cap still allows once sent emails and emails already
   * queued in other sends count, or null on a plan without a cap. The worker
   * checks it again when a send starts, so subscribers added after
   * scheduling cannot push a send past the cap.
   */
  async remainingEmails(
    organizationId: string,
    reservation?: { tx: Prisma.TransactionClient; sendId: string },
  ): Promise<number | null> {
    const plan = await this.resolvePlan(organizationId);
    if (plan === 'unlimited') return null;
    // One snapshot so a concurrent pending -> sent transition can't disappear between counts.
    const used = await runAcrossBrands(() =>
      (reservation?.tx ?? this.prisma).newsletterSendRecipient.count({
        where: scopedWhere(organizationId, {
          OR: [
            { status: 'pending' },
            { status: 'sent', sentAt: { gte: this.monthStart() } },
          ],
          ...(reservation ? { sendId: { not: reservation.sendId } } : {}),
        }),
      }),
    );
    return Math.max(0, NEWSLETTER_PLAN_LIMITS[plan].emailsPerMonth - used);
  }

  /** Refuse a send that would exceed this month's email cap before it starts. */
  async assertSendCapacity(
    organizationId: string,
    recipients: number,
  ): Promise<void> {
    const remaining = await this.remainingEmails(organizationId);
    if (remaining !== null && recipients > remaining) {
      throw new ForbiddenException({
        code: 'NEWSLETTER_SEND_LIMIT',
        // Somebody held to some brands learns nothing about the other brands.
        message: getBrandLimit()
          ? 'This send does not fit the emails your plan has left this month.'
          : `This send needs ${recipients} emails and your plan has ${remaining} left this month.`,
      });
    }
  }

  private async resolvePlan(
    organizationId: string,
  ): Promise<NewsletterPlanKey | 'unlimited'> {
    if (!hasOrganizationBilling()) return 'unlimited';
    return (await this.paidAccess.isSubscriptionGated(organizationId))
      ? 'free'
      : 'paid';
  }

  private countSubscribers(organizationId: string): Promise<number> {
    return this.prisma.brandSubscriber.count({
      where: scopedWhere(organizationId, {
        status: { in: COUNTED_SUBSCRIBER_STATUSES },
      }),
    });
  }

  private monthStart(): Date {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  }

  private countEmailsThisMonth(organizationId: string): Promise<number> {
    return this.prisma.newsletterSendRecipient.count({
      where: scopedWhere(organizationId, {
        sentAt: { gte: this.monthStart() },
        status: 'sent',
      }),
    });
  }
}
