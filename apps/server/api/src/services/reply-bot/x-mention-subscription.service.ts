import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { DEFAULT_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { XActivitySubscriptionService } from '@api/services/reply-bot/x-activity-subscription.service';
import {
  X_MENTION_DELIVERY_TIMEOUT_MS,
  X_MENTION_EVENT_TYPE,
  X_MENTION_LIMIT_RETRY_EVERY,
  X_MENTION_MONTHLY_LIMIT,
  X_MENTION_SUBSCRIPTION_TAG,
} from '@api/services/reply-bot/x-mention.constants';
import { XMentionAlertService } from '@api/services/reply-bot/x-mention-alert.service';
import {
  XMentionUsageService,
  type XMentionUsageSnapshot,
} from '@api/services/reply-bot/x-mention-usage.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { toPrismaCredentialPlatform } from '@genfeedai/contracts';
import { X_MENTIONS_FEATURE_FLAG } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { Injectable } from '@nestjs/common';

const SUBSCRIPTIONS_URL = 'https://api.x.com/2/activity/subscriptions';
const SUBSCRIPTIONS_PAGE_SIZE = 1000;
/** Far above X's 1,500 subscriptions per app; only stops a repeating page token. */
const MAX_SUBSCRIPTION_PAGES = 10;

type XSubscription = {
  event_type?: string;
  filter?: { user_id?: string };
  subscription_id?: string;
  tag?: string;
  webhook_id?: string;
};

type XConnection = { bearerToken: string; webhookUrl: string };

/** The connected X account that receives mentions. */
type XMentionAccount = {
  brandId: string | null;
  credentialId: string;
  organizationId: string;
};

/** The X account to receive mentions for, or why there should be none. */
type XMentionTarget =
  | { account: XMentionAccount; isWanted: true; userId: string }
  | { isWanted: false; reason: 'disabled' | 'disconnected' | 'limit' };

/**
 * Keeps Genfeed's one X mention subscription in step with the `x_mentions`
 * flag, the connected account and the monthly limit (#13965). X bills every
 * delivered mention whether or not Genfeed uses it, so "off" always means
 * unsubscribed. X's own list is the source of truth, and only subscriptions
 * with Genfeed's tag on this deployment's webhook are ever changed.
 *
 * Mentions are a private X event: X creates the subscription only with the
 * mentioned account's own OAuth 2.0 token, and refuses the app bearer
 * (`OauthAccessTokenRequired`). The bearer still manages the webhook and lists
 * and deletes subscriptions, so "off" never depends on that account's sign-in.
 */
@Traced()
@Injectable()
export class XMentionSubscriptionService {
  private readonly context = XMentionSubscriptionService.name;

  constructor(
    private readonly prisma: PrismaService,
    private readonly platformSettings: PlatformSettingsService,
    private readonly xActivity: XActivitySubscriptionService,
    private readonly twitterService: TwitterService,
    private readonly usage: XMentionUsageService,
    private readonly alerts: XMentionAlertService,
    private readonly logger: LoggerService,
  ) {}

  /** Scheduled run: subscribe, unsubscribe or leave things as they are. */
  async reconcile(now = new Date()): Promise<void> {
    const connection = this.connection();
    const account = await this.mentionAccount();
    if (!connection || !account) return;

    const settings = await this.platformSettings.getFeatureSettingsState();
    // Unknown settings must neither start paid traffic nor stop it.
    if (!settings.isResolved) return;

    const usage = await this.usage.currentMonth(now);
    const target = await this.target(
      account,
      settings.settings.flags[X_MENTIONS_FEATURE_FLAG],
      usage,
    );
    try {
      await this.apply(connection, target, DEFAULT_HTTP_TIMEOUT_MS);
    } catch (error: unknown) {
      this.logger.error('X mention subscription update failed', error, {
        context: this.context,
        target,
      });
      if (!target.isWanted) await this.alerts.unsubscribeFailed(usage, now);
      return;
    }
    if (!target.isWanted && target.reason === 'limit') {
      await this.alerts.limitReached(usage);
    }
  }

  /**
   * Counts one delivered mention. The delivery that reaches the monthly limit
   * unsubscribes at once; the scheduled run retries if that fails. Returns
   * whether the mention is below the limit, so it may be acted on.
   */
  async recordDelivery(now = new Date()): Promise<boolean> {
    const usage = await this.usage.recordDelivery(now);
    const overLimit = usage.deliveredMentions - X_MENTION_MONTHLY_LIMIT;
    if (overLimit < 0) return true;
    if (overLimit % X_MENTION_LIMIT_RETRY_EVERY !== 0) return false;

    const connection = this.connection();
    if (!connection) return false;
    try {
      await this.apply(
        connection,
        { isWanted: false, reason: 'limit' },
        X_MENTION_DELIVERY_TIMEOUT_MS,
      );
      await this.alerts.limitReached(usage);
    } catch (error: unknown) {
      this.logger.error('X mention unsubscribe at the limit failed', error, {
        context: this.context,
        deliveredMentions: usage.deliveredMentions,
      });
    }
    return false;
  }

  private connection(): XConnection | null {
    const bearerToken = this.xActivity.getBearerToken();
    return bearerToken
      ? { bearerToken, webhookUrl: this.xActivity.getWebhookUrl() }
      : null;
  }

  private async mentionAccount(): Promise<{
    credentialId: string;
    organizationId: string;
  } | null> {
    const {
      xMentionCredentialId: credentialId,
      xMentionOrganizationId: organizationId,
    } = await this.platformSettings.getSingleton();
    return credentialId && organizationId
      ? { credentialId, organizationId }
      : null;
  }

  private async target(
    account: { credentialId: string; organizationId: string },
    isFlagOn: boolean,
    usage: XMentionUsageSnapshot,
  ): Promise<XMentionTarget> {
    if (!isFlagOn || !this.xActivity.isEnabled()) {
      return { isWanted: false, reason: 'disabled' };
    }
    if (usage.isAtLimit) return { isWanted: false, reason: 'limit' };

    const credential = await this.prisma.credential.findFirst({
      select: { brandId: true, externalId: true },
      where: scopedWhere(account.organizationId, {
        id: account.credentialId,
        isConnected: true,
        isDeleted: false,
        platform: toPrismaCredentialPlatform('twitter'),
      }),
    });
    return credential?.externalId
      ? {
          account: { ...account, brandId: credential.brandId },
          isWanted: true,
          userId: credential.externalId,
        }
      : { isWanted: false, reason: 'disconnected' };
  }

  private async apply(
    connection: XConnection,
    target: XMentionTarget,
    timeoutMs: number,
  ): Promise<void> {
    const { bearerToken, webhookUrl } = connection;
    const existingWebhookId = await this.xActivity.findWebhookId(
      webhookUrl,
      bearerToken,
      timeoutMs,
    );
    const ours = existingWebhookId
      ? await this.listOurs(bearerToken, existingWebhookId, timeoutMs)
      : [];

    const wantedUserId = target.isWanted ? target.userId : null;
    const current = ours.find((row) => row.filter?.user_id === wantedUserId);
    for (const row of ours) {
      if (row !== current) await this.remove(bearerToken, row, timeoutMs);
    }
    if (!target.isWanted || current) return;

    const userToken = await this.userToken(target.account);
    if (!userToken) return;
    const webhookId =
      existingWebhookId ??
      (await this.xActivity.registerWebhook(webhookUrl, bearerToken));
    if (!webhookId) throw new Error('X did not register the webhook');
    await this.create(userToken, webhookId, target.userId, timeoutMs);
  }

  /**
   * The mentions account's OAuth 2.0 token, refreshed through the same path
   * publishing uses, or null when it has none. An expired, revoked or missing
   * sign-in only skips this run: the next scheduled run tries again, and a
   * refresh X refuses disconnects the account like it does for publishing.
   */
  private async userToken(account: XMentionAccount): Promise<string | null> {
    const log = { context: this.context, credentialId: account.credentialId };
    if (!account.brandId) {
      this.logger.error(
        'X mentions not subscribed: the mentions account belongs to no brand; reconnect it from a brand',
        undefined,
        log,
      );
      return null;
    }
    try {
      const { accessToken } = await this.twitterService.getValidCredential(
        account.organizationId,
        account.brandId,
        account.credentialId,
      );
      if (accessToken) return EncryptionUtil.decrypt(accessToken);
      this.logger.error(
        'X mentions not subscribed: the mentions account has no X access token; reconnect it',
        undefined,
        log,
      );
    } catch (error: unknown) {
      this.logger.error(
        'X mentions not subscribed: the mentions account X sign-in could not be renewed; reconnect it if this repeats',
        error,
        log,
      );
    }
    return null;
  }

  private async listOurs(
    bearerToken: string,
    webhookId: string,
    timeoutMs: number,
  ): Promise<XSubscription[]> {
    const ours: XSubscription[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_SUBSCRIPTION_PAGES; page += 1) {
      const query = new URLSearchParams({
        max_results: String(SUBSCRIPTIONS_PAGE_SIZE),
        ...(pageToken ? { pagination_token: pageToken } : {}),
      });
      const body = (await this.request(
        `${SUBSCRIPTIONS_URL}?${query.toString()}`,
        { method: 'GET' },
        bearerToken,
        timeoutMs,
      )) as { data?: XSubscription[]; meta?: { next_token?: string } };
      ours.push(
        ...(body.data ?? []).filter(
          (row) =>
            row.event_type === X_MENTION_EVENT_TYPE &&
            row.tag === X_MENTION_SUBSCRIPTION_TAG &&
            row.webhook_id === webhookId,
        ),
      );
      pageToken = body.meta?.next_token;
      if (!pageToken) break;
    }
    return ours;
  }

  private async create(
    userToken: string,
    webhookId: string,
    userId: string,
    timeoutMs: number,
  ): Promise<void> {
    await this.request(
      SUBSCRIPTIONS_URL,
      {
        body: JSON.stringify({
          event_type: X_MENTION_EVENT_TYPE,
          filter: { user_id: userId },
          tag: X_MENTION_SUBSCRIPTION_TAG,
          webhook_id: webhookId,
        }),
        method: 'POST',
      },
      userToken,
      timeoutMs,
    );
    this.logger.log('Subscribed to X mentions', { context: this.context });
  }

  private async remove(
    bearerToken: string,
    subscription: XSubscription,
    timeoutMs: number,
  ): Promise<void> {
    if (!subscription.subscription_id) {
      throw new Error('X listed a mention subscription without an id');
    }
    const body = (await this.request(
      `${SUBSCRIPTIONS_URL}/${encodeURIComponent(subscription.subscription_id)}`,
      { method: 'DELETE' },
      bearerToken,
      timeoutMs,
    )) as { data?: { deleted?: boolean } };
    if (body.data?.deleted !== true) {
      throw new Error('X did not confirm the mention unsubscribe');
    }
    this.logger.log('Unsubscribed from X mentions', { context: this.context });
  }

  private async request(
    url: string,
    init: { body?: string; method: 'DELETE' | 'GET' | 'POST' },
    token: string,
    timeoutMs: number,
  ): Promise<unknown> {
    const response = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(
        `X ${init.method} subscriptions failed with status ${response.status}: ${text.slice(0, 300)}`,
      );
    }
    return await response.json();
  }
}
