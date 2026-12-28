import { createHash } from 'node:crypto';
import { TrendsService } from '@api/collections/trends/services/trends.service';
import { AUTOMATION_WORKFLOW_IDS } from '@api/collections/workflows/services/automation-workflow-definitions';
import type { TrendNotificationCadence } from '@api/collections/workflows/templates/trend-notification-workflows.template';
import { addTrendDigestAngles } from '@api/collections/workflows/utils/trend-digest-angles.util';
import {
  readSentDigestKeys,
  rememberSentDigestKeys,
} from '@api/collections/workflows/utils/trend-digest-sent-history.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { CacheService } from '@api/services/cache/cache.service';
import { readOrganizationChannels } from '@api/services/notifications/workflow-notifications/organization-channel-switch.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActivityKey,
  ActivitySource,
  ParseMode,
  TrendNotificationFrequency,
} from '@genfeedai/contracts';
import {
  assembleTrendDigest,
  buildTrendDigestHtml,
  buildTrendDigestMessage,
  buildTrendDigestSubject,
  type TrendDigestItem,
  trendDigestItemKey,
} from '@genfeedai/helpers';
import type { Setting } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

type TrendNotificationAction =
  typeof AUTOMATION_WORKFLOW_IDS.TREND_NOTIFICATIONS;

/**
 * Workflow templates speak lowercase cadence (`daily`), the
 * `settings.trendNotificationsFrequency` column speaks Prisma labels (`DAILY`).
 * Exhaustive map — the two vocabularies stay separate on purpose.
 */
const CADENCE_TO_FREQUENCY: Record<
  TrendNotificationCadence,
  TrendNotificationFrequency
> = {
  daily: TrendNotificationFrequency.DAILY,
  hourly: TrendNotificationFrequency.HOURLY,
  weekly: TrendNotificationFrequency.WEEKLY,
};

/** Most topics one summary lists, after the ones already sent are left out. */
const SUMMARY_ITEM_LIMIT = 10;
/** Outlives any pause a run can take between rendering and sending. */
const RENDERED_SUMMARY_TTL_SECONDS = 31 * 24 * 60 * 60;

type DeliveryChannels = {
  email: boolean;
  inApp: boolean;
  telegram: boolean;
};

type TrendSummaryRun = { executionId?: string; organizationId: string };

/** Who gets the summary of one organization and cadence, as of now. */
type SummaryTarget = {
  channels: DeliveryChannels;
  emailAddress: string | null;
  markerKey: string;
  markerTtlSeconds: number;
  minViralScore: number;
  ownerUserId: string;
  telegramChatId: string | null;
};

/** What a run rendered. Delivery sends this, not what the graph hands in. */
type RenderedSummary = {
  markerKey: string;
  minViralScore: number;
  summaryHtml: string;
  summaryMessage: string;
  trends: TrendDigestItem[];
};

export interface TrendNotificationWorkflowResult {
  action: TrendNotificationAction;
  cadence: TrendNotificationCadence;
  channels: DeliveryChannels;
  errors: number;
  organizationId: string;
  reason?: string;
  sent: number;
  skipped: number;
  status: 'completed' | 'skipped';
  trends: number;
}

@Traced()
@Injectable()
export class TrendNotificationWorkflowService {
  private readonly logContext = 'TrendNotificationWorkflowService';

  constructor(
    private readonly prisma: PrismaService,
    private readonly trendsService: TrendsService,
    private readonly cacheService: CacheService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly logger: LoggerService,
    private readonly configService: ConfigService,
  ) {}

  async prepareTrendSummaryNotifications(
    organizationId: string,
    cadence: TrendNotificationCadence,
  ): Promise<Record<string, unknown>> {
    const target = await this.resolveSummaryTarget(organizationId, cadence);
    return 'reason' in target
      ? {
          cadence,
          organizationId,
          reason: target.reason,
          status: 'skipped',
        }
      : { ...target, cadence, organizationId, status: 'prepared' };
  }

  /**
   * The videos and topics that match the niche of the organization's default
   * brand. A brand without a niche gets no summary, never the global chart.
   */
  async readTrendSummaryVideos(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const state = this.readRecord(input.state);
    if (state.status !== 'prepared') return { trends: [] };
    const minViralScore =
      typeof state.minViralScore === 'number' ? state.minViralScore : 70;
    try {
      const sources = await this.trendsService.getBrandDigestSources(
        organizationId,
        { minViralScore },
      );
      if (!sources) return { reason: 'brand_niche_missing', trends: [] };
      return {
        ...(sources.brand.description
          ? { brandDescription: sources.brand.description }
          : {}),
        brandLabel: sources.brand.label,
        trends: assembleTrendDigest(
          {
            hashtags: [],
            sounds: [],
            topics: sources.topics,
            videos: sources.videos,
          },
          { minViralScore },
        ).items,
      };
    } catch (error) {
      this.logger.error(
        `${this.logContext} failed to read the brand niche trends`,
        error,
      );
      return { trends: [] };
    }
  }

  /**
   * Organizations run a pinned version of the summary workflow, which has one
   * node for hashtags and one for sounds. Neither is something to post about,
   * so a niche summary has none and both nodes return an empty list.
   */
  readNothingToPostAbout(): Record<string, unknown> {
    return { trends: [] };
  }

  async renderTrendSummaryNotifications(
    run: TrendSummaryRun,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const state = this.readRecord(input.state);
    if (state.status !== 'prepared') return state;
    const source = this.readRecord(input.videos);
    const found = Array.isArray(source.trends)
      ? (source.trends as TrendDigestItem[])
      : [];
    if (found.length === 0) {
      return {
        ...state,
        reason: typeof source.reason === 'string' ? source.reason : 'no_trends',
        status: 'skipped',
        trends: found,
      };
    }
    // The stored trends only change when a refresh ran, which is once every few
    // days. A window with nothing new since the last summary sends nothing,
    // instead of the same items again as new.
    const { organizationId } = run;
    const cadence = this.requiredCadence(state.cadence);
    const target = await this.resolveSummaryTarget(organizationId, cadence);
    if ('reason' in target) {
      return {
        cadence,
        organizationId,
        reason: target.reason,
        status: 'skipped',
      };
    }
    const sentKeys = await readSentDigestKeys(
      this.cacheService,
      organizationId,
    );
    const fresh = found
      .filter((item) => !sentKeys.has(trendDigestItemKey(item)))
      .slice(0, SUMMARY_ITEM_LIMIT);
    if (fresh.length === 0) {
      return {
        ...state,
        reason: 'no_new_trends',
        status: 'skipped',
        trends: fresh,
      };
    }
    const acquired = await this.cacheService.acquireLock(
      target.markerKey,
      target.markerTtlSeconds,
    );
    if (!acquired) {
      return {
        ...state,
        reason: 'notification_window_already_sent',
        status: 'skipped',
        trends: fresh,
      };
    }
    await rememberSentDigestKeys(this.cacheService, organizationId, fresh);
    // Written only now: a summary that is not sent must not pay for ideas.
    const brandLabel =
      typeof source.brandLabel === 'string' ? source.brandLabel : undefined;
    const trends = brandLabel
      ? await addTrendDigestAngles(this.trendsService, fresh, {
          description:
            typeof source.brandDescription === 'string'
              ? source.brandDescription
              : undefined,
          label: brandLabel,
        })
      : fresh;
    const options = {
      appUrl: String(this.configService.get('GENFEEDAI_APP_URL') ?? ''),
      brandLabel,
    };
    const rendered: RenderedSummary = {
      markerKey: target.markerKey,
      minViralScore: target.minViralScore,
      summaryHtml: buildTrendDigestHtml(trends, options),
      summaryMessage: buildTrendDigestMessage(trends, options),
      trends,
    };
    const stored = await this.cacheService.set(
      this.renderedSummaryKey(run, cadence),
      rendered,
      { ttl: RENDERED_SUMMARY_TTL_SECONDS },
    );
    if (!stored) {
      throw new Error('The rendered trend summary could not be stored');
    }
    return {
      ...state,
      ...target,
      ...rendered,
      cadence,
      organizationId,
      status: 'rendered',
    };
  }

  async deliverTrendSummaryChannel(
    channel: 'email' | 'inApp' | 'telegram',
    run: TrendSummaryRun,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const notSent = { channel, sent: 0, skipped: true };
    const state = this.readRecord(input.state);
    if (state.status !== 'rendered') return notSent;
    const cadence = this.requiredCadence(state.cadence);
    const { organizationId } = run;
    try {
      const rendered = await this.cacheService.get<RenderedSummary>(
        this.renderedSummaryKey(run, cadence),
      );
      if (!rendered) return notSent;
      // Read at send time: a run can wait long enough for the owner to change.
      const target = await this.resolveSummaryTarget(organizationId, cadence);
      if ('reason' in target || !target.channels[channel]) return notSent;
      const { markerKey, trends } = rendered;
      if (channel === 'telegram') {
        const chatId = this.requiredString(
          target.telegramChatId,
          'telegramChatId',
        );
        await this.activityRecorder.dispatch({
          deduplicationKey: `message.trend-summary/${markerKey}/telegram`,
          messages: [
            {
              destination: chatId,
              message: {
                action: 'send_message',
                payload: {
                  chatId,
                  message: rendered.summaryMessage,
                  options: { parse_mode: ParseMode.MARKDOWN },
                },
                type: 'telegram',
              },
            },
          ],
          organizationId,
          source: { id: markerKey, type: 'trend_summary' },
          topic: 'trends.summary',
        });
      } else if (channel === 'email') {
        const to = this.requiredString(target.emailAddress, 'emailAddress');
        await this.activityRecorder.dispatch({
          deduplicationKey: `message.trend-summary/${markerKey}/email`,
          messages: [
            {
              destination: to,
              message: {
                action: 'send_email',
                payload: {
                  html: rendered.summaryHtml,
                  subject: buildTrendDigestSubject(trends, cadence),
                  to,
                },
                type: 'email',
              },
            },
          ],
          organizationId,
          source: { id: markerKey, type: 'trend_summary' },
          topic: 'trends.summary',
        });
      } else {
        await this.activityRecorder.record({
          alert: {
            deduplicationKey: `${ActivityKey.TREND_SUMMARY_READY}/${markerKey}`,
            payload: {
              cadence,
              minViralScore: rendered.minViralScore,
              trends,
            },
          },
          key: ActivityKey.TREND_SUMMARY_READY,
          organizationId,
          source: ActivitySource.TREND_SCAN,
          userId: target.ownerUserId,
          value: `${trends.length} trending topics`,
        });
      }
      return { channel, sent: 1 };
    } catch (error) {
      this.logDeliveryError(channel, error, cadence, organizationId);
      return { channel, errors: 1, sent: 0 };
    }
  }

  finalizeTrendSummaryNotifications(
    organizationId: string,
    input: Record<string, unknown>,
  ): TrendNotificationWorkflowResult {
    const prepared = this.readRecord(input.prepared);
    const cadence = this.requiredCadence(prepared.cadence);
    if (prepared.status === 'skipped') {
      return this.skipped(
        cadence,
        organizationId,
        this.requiredString(prepared.reason, 'reason'),
      );
    }
    const deliveries = ['telegram', 'email', 'inApp'].map((key) =>
      this.readRecord(input[key]),
    );
    const sent = deliveries.reduce(
      (sum, delivery) => sum + (delivery.sent === 1 ? 1 : 0),
      0,
    );
    return {
      action: AUTOMATION_WORKFLOW_IDS.TREND_NOTIFICATIONS,
      cadence,
      channels: this.readRecord(prepared.channels) as DeliveryChannels,
      errors: deliveries.reduce(
        (sum, delivery) => sum + (delivery.errors === 1 ? 1 : 0),
        0,
      ),
      organizationId,
      sent,
      skipped: sent === 0 ? 1 : 0,
      status: 'completed',
      trends: Array.isArray(prepared.trends) ? prepared.trends.length : 0,
    };
  }

  private async resolveSummaryTarget(
    organizationId: string,
    cadence: TrendNotificationCadence,
  ): Promise<SummaryTarget | { reason: string }> {
    const ownerUserId = await this.findOrganizationOwner(organizationId);
    if (!ownerUserId) return { reason: 'organization_owner_missing' };

    const setting = await this.findOwnerSetting(ownerUserId, cadence);
    if (!setting) return { reason: 'settings_missing' };

    const channels = this.resolveRecipients(
      setting,
      await readOrganizationChannels(this.prisma, organizationId),
    );
    if (!channels.email && !channels.inApp && !channels.telegram) {
      return { reason: 'recipients_missing' };
    }

    return {
      channels,
      emailAddress: setting.trendNotificationsEmailAddress,
      markerKey: this.idempotencyKey(
        organizationId,
        cadence,
        ownerUserId,
        setting,
      ),
      markerTtlSeconds: this.markerTtlSeconds(cadence),
      minViralScore: setting.trendNotificationsMinViralScore || 70,
      ownerUserId,
      telegramChatId: setting.trendNotificationsTelegramChatId,
    };
  }

  /** The owner, only while still an active member of the organization. */
  private async findOrganizationOwner(
    organizationId: string,
  ): Promise<string | null> {
    const organization = await this.prisma.organization.findFirst({
      select: { userId: true },
      where: { id: organizationId, isDeleted: false },
    });
    if (!organization?.userId) return null;

    const member = await this.prisma.member.findFirst({
      select: { id: true },
      where: {
        isActive: true,
        isDeleted: false,
        organizationId,
        user: { is: { isDeleted: false } },
        userId: organization.userId,
      },
    });
    return member ? organization.userId : null;
  }

  private async findOwnerSetting(
    userId: string,
    cadence: TrendNotificationCadence,
  ): Promise<Setting | null> {
    return this.prisma.setting.findFirst({
      where: {
        isDeleted: false,
        OR: [
          { isTrendNotificationsEmail: true },
          { isTrendNotificationsInApp: true },
          { isTrendNotificationsTelegram: true },
        ],
        trendNotificationsFrequency: CADENCE_TO_FREQUENCY[cadence],
        userId,
      },
    });
  }

  /** The owner's own choices, within what the organization allows. */
  private resolveRecipients(
    setting: Setting,
    allowed: { email: boolean; telegram: boolean },
  ): DeliveryChannels {
    return {
      email:
        allowed.email &&
        setting.isTrendNotificationsEmail &&
        Boolean(setting.trendNotificationsEmailAddress),
      inApp: setting.isTrendNotificationsInApp,
      telegram:
        allowed.telegram &&
        setting.isTrendNotificationsTelegram &&
        Boolean(setting.trendNotificationsTelegramChatId),
    };
  }

  private idempotencyKey(
    organizationId: string,
    cadence: TrendNotificationCadence,
    userId: string,
    setting: Setting,
  ): string {
    const recipientFingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          email: setting.trendNotificationsEmailAddress ?? null,
          emailEnabled: setting.isTrendNotificationsEmail,
          inAppEnabled: setting.isTrendNotificationsInApp,
          telegram: setting.trendNotificationsTelegramChatId ?? null,
          telegramEnabled: setting.isTrendNotificationsTelegram,
        }),
      )
      .digest('hex')
      .slice(0, 16);

    return [
      'workflow-trend-summary',
      organizationId,
      cadence,
      userId,
      recipientFingerprint,
      this.windowKey(cadence),
    ].join(':');
  }

  private renderedSummaryKey(
    run: TrendSummaryRun,
    cadence: TrendNotificationCadence,
  ): string {
    return this.cacheService.generateKey(
      'trends:summary-rendered',
      run.organizationId,
      this.requiredString(run.executionId, 'executionId'),
      cadence,
    );
  }

  private windowKey(cadence: TrendNotificationCadence): string {
    const now = new Date();
    if (cadence === 'hourly') {
      return now.toISOString().slice(0, 13);
    }
    if (cadence === 'weekly') {
      return this.isoWeekKey(now);
    }
    return now.toISOString().slice(0, 10);
  }

  private isoWeekKey(date: Date): string {
    const utc = new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
    );
    const day = utc.getUTCDay() || 7;
    utc.setUTCDate(utc.getUTCDate() + 4 - day);
    const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
    const week = Math.ceil(
      ((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7,
    );
    return `${utc.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
  }

  private markerTtlSeconds(cadence: TrendNotificationCadence): number {
    if (cadence === 'hourly') {
      return 7200;
    }
    if (cadence === 'weekly') {
      return 691_200;
    }
    return 93_600;
  }

  private skipped(
    cadence: TrendNotificationCadence,
    organizationId: string,
    reason: string,
  ): TrendNotificationWorkflowResult {
    return {
      action: AUTOMATION_WORKFLOW_IDS.TREND_NOTIFICATIONS,
      cadence,
      channels: { email: false, inApp: false, telegram: false },
      errors: 0,
      organizationId,
      reason,
      sent: 0,
      skipped: 1,
      status: 'skipped',
      trends: 0,
    };
  }

  private logDeliveryError(
    channel: string,
    error: unknown,
    cadence: TrendNotificationCadence,
    organizationId: string,
  ): void {
    this.logger.error(`${this.logContext} delivery failed`, {
      cadence,
      channel,
      error: error instanceof Error ? error.message : String(error),
      organizationId,
    });
  }

  private readRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private requiredCadence(value: unknown): TrendNotificationCadence {
    if (value === 'hourly' || value === 'daily' || value === 'weekly')
      return value;
    throw new Error('cadence must be hourly, daily, or weekly');
  }

  private requiredString(value: unknown, field: string): string {
    if (typeof value !== 'string' || value.length === 0)
      throw new Error(`${field} is required`);
    return value;
  }
}
