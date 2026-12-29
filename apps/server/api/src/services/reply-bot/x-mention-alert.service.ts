import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { listOperatorEmails } from '@api/services/activity-recording/operator-recipients.util';
import { X_MENTION_MONTHLY_LIMIT } from '@api/services/reply-bot/x-mention.constants';
import type { XMentionUsageSnapshot } from '@api/services/reply-bot/x-mention-usage.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { buildSystemEmailHtml } from '@helpers/email/system-email.helper';
import { buildEmailKeyValueRows } from '@helpers/email/system-email-blocks.helper';
import { buildAlertEmailBody } from '@helpers/email/system-email-templates.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const DEFAULT_APP_URL = 'https://app.genfeed.ai';
const TRAILING_SLASH_PATTERN = /\/+$/;

type XMentionAlert = {
  deduplicationKey: string;
  headline: string;
  subject: string;
  summary: string;
};

/** Emails the platform operators when X mentions stop, or fail to stop. */
@Traced()
@Injectable()
export class XMentionAlertService {
  private readonly context = XMentionAlertService.name;

  constructor(
    private readonly prisma: PrismaService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly logger: LoggerService,
    private readonly config: ConfigService,
  ) {}

  /** Once per month: the limit was reached and X confirmed mentions are off. */
  async limitReached(usage: XMentionUsageSnapshot): Promise<void> {
    await this.send(usage, {
      deduplicationKey: `x-mention-limit/${usage.monthStart.toISOString().slice(0, 7)}`,
      headline: 'X mentions stopped for the month',
      subject: 'X mentions reached the monthly spending limit',
      summary:
        'Genfeed unsubscribed from X mentions, so X stops billing for them. Mentions start agent threads again on the first of next month. To keep them off, switch off X mentions on the flags page.',
    });
  }

  /** Once per day while it lasts: mentions should be off and X may still bill. */
  async unsubscribeFailed(
    usage: XMentionUsageSnapshot,
    now: Date,
  ): Promise<void> {
    await this.send(usage, {
      deduplicationKey: `x-mention-unsubscribe-failed/${now.toISOString().slice(0, 10)}`,
      headline: 'X mentions could not be stopped',
      subject: 'X may still be billing for mentions',
      summary:
        'Mentions should be off, but X did not confirm the unsubscribe. X keeps billing each mention until it does. Genfeed tries again every 15 minutes. To stop it now, delete the mention subscription in the X developer console.',
    });
  }

  private async send(
    usage: XMentionUsageSnapshot,
    alert: XMentionAlert,
  ): Promise<void> {
    const recipients = await listOperatorEmails(this.prisma);
    if (recipients.length === 0) {
      this.logger.warn('X mention alert has no operator recipient', {
        context: this.context,
        deduplicationKey: alert.deduplicationKey,
      });
      return;
    }
    const html = this.buildHtml(usage, alert);
    await this.activityRecorder.dispatch({
      deduplicationKey: alert.deduplicationKey,
      messages: recipients.map((to) => ({
        destination: to,
        message: {
          action: 'send_email',
          payload: { html, subject: alert.subject, to },
          type: 'email',
        },
      })),
      organizationId: null,
      source: { id: alert.deduplicationKey, type: 'x_mention_usage' },
      topic: 'operator.alerts',
    });
  }

  private buildHtml(
    usage: XMentionUsageSnapshot,
    alert: XMentionAlert,
  ): string {
    const appUrl = (
      this.config.get('GENFEEDAI_APP_URL') ?? DEFAULT_APP_URL
    ).replace(TRAILING_SLASH_PATTERN, '');
    const spend = `$${usage.estimatedSpendUsd.toFixed(2)}`;
    return buildSystemEmailHtml({
      action: {
        label: 'Open flags',
        url: `${appUrl}${APP_ROUTES.ADMIN.PLATFORM.FLAGS}`,
      },
      appUrl,
      bodyHtml:
        buildAlertEmailBody({
          area: 'X mentions',
          headline: alert.headline,
          label: `${usage.deliveredMentions} mentions, about ${spend}`,
          summary: alert.summary,
          tone: 'warning',
        }) +
        buildEmailKeyValueRows([
          { label: 'Month', value: usage.monthStart.toISOString().slice(0, 7) },
          {
            label: 'Mentions delivered',
            value: String(usage.deliveredMentions),
          },
          { label: 'Monthly limit', value: String(X_MENTION_MONTHLY_LIMIT) },
          { label: 'Estimated spend', value: spend },
        ]),
      title: alert.subject,
    });
  }
}
