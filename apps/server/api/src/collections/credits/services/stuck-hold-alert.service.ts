import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { CreditReservationStatus } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
  MEDIA_GENERATION_WORKLOAD_TYPE,
} from '@genfeedai/contracts/constants';
import { buildSystemEmailHtml } from '@helpers/email/system-email.helper';
import { buildEmailKeyValueRows } from '@helpers/email/system-email-blocks.helper';
import { buildAlertEmailBody } from '@helpers/email/system-email-templates.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** A hold this long past its lease is stuck, not slow. */
const STUCK_AFTER_MS = 60 * 60 * 1000;
/** Holds older than this were handled or written off long ago. */
const LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
/** One sweep never mails more than this, so an old backlog arrives over a few runs. */
const MAX_ALERTS_PER_SWEEP = 20;
const DEFAULT_APP_URL = 'https://app.genfeed.ai';
const TRAILING_SLASH_PATTERN = /\/+$/;

/**
 * Emails the platform operators about a generation credit hold that outlived
 * its lease and is still reserved. Such a hold is kept on purpose when a
 * provider's outcome is unknown, so it never frees itself and the customer's
 * credits stay locked until an operator releases or charges it.
 */
@Traced()
@Injectable()
export class StuckHoldAlertService {
  private readonly context = StuckHoldAlertService.name;

  constructor(
    private readonly prisma: PrismaService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly logger: LoggerService,
    private readonly config: ConfigService,
  ) {}

  /** Returns how many alerts it queued. Each hold alerts once: the key is its id. */
  async alertOperators(now = new Date()): Promise<number> {
    // tenant-scope-ignore: platform sweep; each alert names the hold's own organization
    const holds = await this.prisma.creditReservation.findMany({
      orderBy: { expiresAt: 'desc' },
      take: MAX_ALERTS_PER_SWEEP,
      where: {
        createdAt: { gte: new Date(now.getTime() - LOOKBACK_MS) },
        expiresAt: { lte: new Date(now.getTime() - STUCK_AFTER_MS) },
        isDeleted: false,
        status: CreditReservationStatus.RESERVED,
        workloadType: {
          in: [
            MEDIA_GENERATION_WORKLOAD_TYPE,
            MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
          ],
        },
      },
    });
    if (holds.length === 0) return 0;
    const recipients = await this.operatorEmails();
    if (recipients.length === 0) {
      this.logger.warn('Stuck credit hold alert has no operator recipient', {
        context: this.context,
      });
      return 0;
    }
    // tenant-scope-ignore: platform sweep; organizations are read by id for the alert text only
    const organizations = await this.prisma.organization.findMany({
      select: { id: true, label: true, slug: true },
      where: {
        id: { in: [...new Set(holds.map((hold) => hold.organizationId))] },
      },
    });
    const organizationById = new Map(
      organizations.map((organization) => [organization.id, organization]),
    );
    const appUrl = (
      this.config.get('GENFEEDAI_APP_URL') ?? DEFAULT_APP_URL
    ).replace(TRAILING_SLASH_PATTERN, '');
    let queued = 0;
    for (const hold of holds) {
      try {
        const organization = organizationById.get(hold.organizationId);
        const email = buildStuckHoldEmail({
          amount: hold.amount,
          appUrl,
          createdAt: hold.createdAt,
          expiresAt: hold.expiresAt,
          organizationId: hold.organizationId,
          organizationLabel: organization?.label ?? hold.organizationId,
          reservationId: hold.id,
        });
        await this.activityRecorder.dispatch({
          deduplicationKey: `credit-hold-stuck/${hold.id}`,
          messages: recipients.map((to) => ({
            destination: to,
            message: {
              action: 'send_email',
              payload: { html: email.html, subject: email.subject, to },
              type: 'email',
            },
          })),
          organizationId: null,
          source: { id: hold.id, type: 'credit_reservation' },
          topic: 'operator.alerts',
        });
        queued += 1;
      } catch (error: unknown) {
        this.logger.error('Stuck credit hold alert failed', error, {
          context: this.context,
          reservationId: hold.id,
        });
      }
    }
    return queued;
  }

  private async operatorEmails(): Promise<string[]> {
    // tenant-scope-ignore: platform operators are not tenant data
    const admins = await this.prisma.user.findMany({
      select: { email: true },
      take: 50,
      where: { isDeleted: false, platformRole: 'SUPERADMIN' },
    });
    return [
      ...new Set(
        admins
          .map((admin) => admin.email?.trim())
          .filter((email): email is string => Boolean(email)),
      ),
    ];
  }
}

/**
 * The admin page for one organization's credit holds. It opens the holds panel
 * for `organizationId`; the search term makes sure the organization is on the
 * page the list shows.
 */
export function buildCreditHoldsUrl(input: {
  appUrl: string;
  organizationId: string;
  organizationLabel: string;
}): string {
  const query = new URLSearchParams({
    creditHolds: input.organizationId,
    q: input.organizationLabel,
  });
  return `${input.appUrl}${APP_ROUTES.ADMIN.CUSTOMERS.SUBSCRIPTIONS}?${query.toString()}`;
}

export function buildStuckHoldEmail(input: {
  amount: number;
  appUrl?: string;
  createdAt: Date;
  expiresAt: Date;
  organizationId: string;
  organizationLabel: string;
  reservationId: string;
}): { html: string; subject: string } {
  const credits = Number.isInteger(input.amount)
    ? String(input.amount)
    : input.amount.toFixed(2);
  const subject = `Credits locked: ${credits} for ${input.organizationLabel}`;
  const summary =
    'A generation hold is still reserved after its lease ran out. The provider outcome was unknown when it was kept. Open the credit holds page to release it if the output never arrived, or charge it if the output was delivered. Left alone, it is released 7 days after the lease ended.';
  const appUrl = input.appUrl ?? DEFAULT_APP_URL;
  const rows = [
    { label: 'Organization', value: input.organizationLabel },
    { label: 'Credits held', value: credits },
    { label: 'Reservation', value: input.reservationId },
    { label: 'Created', value: input.createdAt.toISOString() },
    { label: 'Lease ended', value: input.expiresAt.toISOString() },
  ];
  return {
    html: buildSystemEmailHtml({
      action: {
        label: 'Review credit hold',
        url: buildCreditHoldsUrl({
          appUrl,
          organizationId: input.organizationId,
          organizationLabel: input.organizationLabel,
        }),
      },
      appUrl,
      bodyHtml:
        buildAlertEmailBody({
          area: 'Credits',
          headline: 'Credits locked',
          label: `${credits} credits for ${input.organizationLabel}`,
          summary,
          tone: 'warning',
        }) + buildEmailKeyValueRows(rows),
      title: subject,
    }),
    subject,
  };
}
