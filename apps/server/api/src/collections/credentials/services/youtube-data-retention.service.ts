import { deleteStoredYoutubeData } from '@api/collections/credentials/services/youtube-stored-data-deletion.util';
import {
  addDays,
  dateYoutubeDeletion,
} from '@api/collections/credentials/utils/youtube-data-deletion-schedule.util';
import { emptyOldYoutubeCollectedData } from '@api/collections/source-posts/utils/youtube-collected-data-deletion.util';
import { deleteOldYoutubeTrendData } from '@api/collections/trends/utils/youtube-trend-data-deletion.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { listOperatorEmails } from '@api/services/activity-recording/operator-recipients.util';
import { socialAvatarStorageKey } from '@api/services/email-media/email-media-url.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  type Prisma,
  CredentialPlatform as PrismaPlatform,
} from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { buildSystemEmailHtml } from '@helpers/email/system-email.helper';
import { buildAlertEmailBody } from '@helpers/email/system-email-templates.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable } from '@nestjs/common';

const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_TIMEOUT_MS = 10_000;
const DEFAULT_APP_URL = 'https://app.genfeed.ai';
const BATCH_SIZE = 500;
const DELETION_TIMEOUT_MS = 120_000;
/** In a row: Google is most likely down, so the sweep ends and runs again. */
const MAX_CONSECUTIVE_FAILURES = 10;

/** Access removed at Google: inside YouTube's 30 days, with room for a late check. */
const YOUTUBE_REMOVED_DELETION_DAYS = 25;
/** Soon enough to act within the day left after a disconnect's date. */
const YOUTUBE_OVERDUE_ALERT_DAYS = 0.25;

const CHANNEL_SELECT = {
  accessToken: true,
  brandId: true,
  externalId: true,
  id: true,
  organizationId: true,
  refreshToken: true,
} as const;

type ChannelRow = Prisma.CredentialGetPayload<{
  select: typeof CHANNEL_SELECT;
}>;

/** Google answers nobody right now, whichever channel is asked about. */
class GoogleUnavailableError extends Error {}

type RevokeOutcome = 'refused' | 'revoked' | 'unavailable';

/** No token is left, and the channel has to be authorized again. */
const DISCONNECTED = {
  accessToken: null,
  accessTokenExpiry: null,
  isConnected: false,
  refreshToken: null,
  refreshTokenExpiry: null,
} as const;

/**
 * What happens to YouTube data when access ends. A deletion is dated when the
 * member disconnects the channel, deletes its brand, workspace or account, or
 * when Google answers `invalid_grant`. Any other failure deletes nothing and
 * alerts the operators.
 *
 * It also deletes trends, videos of followed channels and listening evidence
 * before YouTube's 30 days for them are over.
 *
 * Only the sweep talks to Google: a request may not ask whether another
 * workspace still uses the channel, and revoking would end that one too. A
 * dated channel that still holds a token is waiting to be revoked.
 * Only a reconnect removes the date (`keepReauthorizedYoutubeData`).
 */
@Traced()
@Injectable()
export class YoutubeDataRetentionService {
  private readonly context = YoutubeDataRetentionService.name;

  constructor(
    private readonly prisma: PrismaService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly logger: LoggerService,
    private readonly config: ConfigService,
    private readonly files: FilesClientService,
  ) {}

  /** One run: revoke what is waiting, delete what is due or old, then ask Google. */
  async sweep(now = new Date()): Promise<void> {
    await this.revokeWaiting(now);
    await this.deleteDueData(now);
    await this.alertOverdue(now);
    await this.deleteOldReadData(now);
    await this.checkLostConnections(now);
  }

  /** Revokes dated channels that still hold a token. */
  async revokeWaiting(now = new Date()): Promise<void> {
    // tenant-scope-ignore: platform retention sweep over every tenant's channels
    const waiting = await this.prisma.credential.findMany({
      orderBy: { dataDeletionDueAt: 'asc' },
      select: CHANNEL_SELECT,
      take: BATCH_SIZE,
      where: {
        dataDeletionDueAt: { not: null },
        platform: PrismaPlatform.YOUTUBE,
        OR: [{ accessToken: { not: null } }, { refreshToken: { not: null } }],
      },
    });
    let failures = 0;
    for (const channel of waiting) {
      const stillWaiting = {
        accessToken: channel.accessToken,
        dataDeletionDueAt: { not: null },
        id: channel.id,
        refreshToken: channel.refreshToken,
      };
      // A reconnect in the meantime shares the grant a revoke would end.
      // tenant-scope-ignore: platform retention sweep; one credential by id
      const isWaiting = await this.prisma.credential.count({
        where: { ...stillWaiting, organizationId: channel.organizationId },
      });
      if (isWaiting === 0) continue;
      const outcome = await this.revokeChannel(channel, now);
      failures = outcome === 'unavailable' ? failures + 1 : 0;
      if (failures >= MAX_CONSECUTIVE_FAILURES) return;
      if (outcome !== 'revoked') continue;
      // A reconnect in the meantime brought a new token: leave that one alone.
      // tenant-scope-ignore: platform retention sweep; one credential by id
      await this.prisma.credential.updateMany({
        data: { ...DISCONNECTED, grantedScopes: [], isDeleted: true },
        where: { ...stillWaiting, organizationId: channel.organizationId },
      });
    }
  }

  /** Asks Google why a channel stopped working. */
  async checkLostConnections(now = new Date()): Promise<void> {
    // tenant-scope-ignore: platform retention sweep over every tenant's channels
    const lost = await this.prisma.credential.findMany({
      orderBy: { updatedAt: 'asc' },
      select: CHANNEL_SELECT,
      take: BATCH_SIZE,
      where: {
        dataDeletionDueAt: null,
        externalId: { not: null },
        isConnected: false,
        isDeleted: false,
        platform: PrismaPlatform.YOUTUBE,
      },
    });
    let failures = 0;
    for (const channel of lost) {
      failures = (await this.checkChannel(channel, now)) ? 0 : failures + 1;
      if (failures >= MAX_CONSECUTIVE_FAILURES) return;
    }
  }

  /** Deletes the data of every channel whose date has passed. */
  async deleteDueData(now = new Date()): Promise<void> {
    // tenant-scope-ignore: platform retention sweep over every tenant's channels
    const due = await this.prisma.credential.findMany({
      orderBy: { dataDeletionDueAt: 'asc' },
      select: {
        brandId: true,
        externalAvatar: true,
        externalId: true,
        id: true,
        organizationId: true,
      },
      take: BATCH_SIZE,
      where: {
        dataDeletionDueAt: { lte: now },
        platform: PrismaPlatform.YOUTUBE,
      },
    });

    for (const channel of due) {
      const { brandId, externalAvatar, externalId, id, organizationId } =
        channel;
      if (!organizationId) continue;
      try {
        const isDeleted = await this.prisma.$transaction(
          async (tx) => {
            // Locks the row: a reconnect either removed the date before this,
            // or waits until the data is gone.
            // sql-risk-audit: ignore bulk-write-tenant-review -- One credential by id, bound to its organization; must include disconnected rows.
            // tenant-scope-ignore: bound to organizationId and must include disconnected rows
            const claimed = await tx.credential.updateMany({
              data: { isConnected: false },
              where: { dataDeletionDueAt: { lte: now }, id, organizationId },
            });
            if (claimed.count === 0) return false;
            if (brandId && externalId) {
              const connected = await tx.credential.count({
                where: {
                  brandId,
                  dataDeletionDueAt: null,
                  externalId,
                  isConnected: true,
                  isDeleted: false,
                  organizationId,
                  platform: PrismaPlatform.YOUTUBE,
                },
              });
              // The brand still has the channel, so its data stays.
              if (connected > 0) {
                // sql-risk-audit: ignore bulk-write-tenant-review -- One credential by id, bound to its organization; must include disconnected rows.
                // tenant-scope-ignore: bound to organizationId and must include disconnected rows
                await tx.credential.updateMany({
                  data: { dataDeletionDueAt: null },
                  where: { id, organizationId },
                });
                return false;
              }
            }
            const avatarKey = socialAvatarStorageKey(externalAvatar);
            // First, because its address goes with the row. A failure keeps
            // the date, so the next sweep starts over.
            if (avatarKey) await this.files.deleteStoredObject(avatarKey);
            await deleteStoredYoutubeData(tx, organizationId, [id]);
            return true;
          },
          { timeout: DELETION_TIMEOUT_MS },
        );
        if (isDeleted) {
          this.logger.log('YouTube data deleted', {
            context: this.context,
            credentialId: id,
          });
        }
      } catch (error: unknown) {
        await this.alert(
          `youtube-deletion-failed/${id}/${dayOf(now)}`,
          'YouTube data deletion failed',
          'Nothing was deleted from the database. Genfeed tries again within 15 minutes; YouTube allows 7 days after a disconnect and 30 after access is removed at Google.',
          error,
        );
      }
    }
  }

  /** Data read from YouTube that belongs to no connected channel. */
  private async deleteOldReadData(now: Date): Promise<void> {
    const kinds = [
      { deleteOld: deleteOldYoutubeTrendData, name: 'trend' },
      { deleteOld: emptyOldYoutubeCollectedData, name: 'collected' },
    ];
    for (const { deleteOld, name } of kinds) {
      try {
        const deleted = await deleteOld(this.prisma, now);
        if (deleted > 0) {
          this.logger.log(`Old YouTube ${name} data deleted`, {
            context: this.context,
            deleted,
          });
        }
      } catch (error: unknown) {
        await this.alert(
          `youtube-${name}-deletion-failed/${dayOf(now)}`,
          `Old YouTube ${name} data could not be deleted`,
          'YouTube allows this data for 30 days and Genfeed deletes it after 28. Genfeed tries again within 15 minutes; fix the cause within two days.',
          error,
        );
      }
    }
  }

  /** Data still stored hours after its date: every sweep since has failed. */
  private async alertOverdue(now: Date): Promise<void> {
    // tenant-scope-ignore: platform retention sweep over every tenant's channels
    const overdue = await this.prisma.credential.count({
      where: {
        dataDeletionDueAt: { lte: addDays(now, -YOUTUBE_OVERDUE_ALERT_DAYS) },
        platform: PrismaPlatform.YOUTUBE,
      },
    });
    if (overdue === 0) return;
    await this.alert(
      `youtube-deletion-overdue/${dayOf(now)}`,
      'URGENT: YouTube data is past its deletion date',
      `${overdue} channel(s) should have been deleted more than 6 hours ago. Every retry has failed so far. Fix the cause now: for a disconnected channel YouTube's limit is less than a day away.`,
    );
  }

  /** False when Google is unavailable, not when only this token fails. */
  private async checkChannel(channel: ChannelRow, now: Date): Promise<boolean> {
    try {
      if (!channel.refreshToken) {
        throw new Error('No refresh token is stored');
      }
      const isRemoved = await this.isRemovedAtGoogle(
        EncryptionUtil.decrypt(channel.refreshToken),
      );
      if (isRemoved) await this.recordRemovedAccess(channel, now);
      else
        await this.alertUnknown(
          channel,
          'Google still accepts the stored token',
        );
      return true;
    } catch (error: unknown) {
      await this.alertUnknown(channel, error);
      return !(error instanceof GoogleUnavailableError);
    }
  }

  private async alertUnknown(
    channel: ChannelRow,
    reason: unknown,
  ): Promise<void> {
    await this.alert(
      `youtube-connection-check-failed/${channel.id}`,
      'A YouTube channel is disconnected for an unknown reason',
      'Genfeed could not confirm that access was removed at Google, so nothing is deleted. Check the connection.',
      reason,
    );
  }

  private async recordRemovedAccess(
    channel: ChannelRow,
    now: Date,
  ): Promise<void> {
    const dueAt = addDays(now, YOUTUBE_REMOVED_DELETION_DAYS);
    // One transaction: a reconnect waits for both writes, then clears the date.
    const isLost = await this.prisma.$transaction(async (tx) => {
      // A refresh or reconnect in the meantime brought a new token.
      // tenant-scope-ignore: platform retention sweep; one credential by id
      const lost = await tx.credential.updateMany({
        data: { ...DISCONNECTED, dataDeletionDueAt: dueAt },
        where: {
          dataDeletionDueAt: null,
          id: channel.id,
          organizationId: channel.organizationId,
          refreshToken: channel.refreshToken,
        },
      });
      if (lost.count === 0) return false;
      await dateYoutubeDeletion(tx, channel, dueAt);
      return true;
    });
    if (!isLost) return;
    await this.alert(
      `youtube-access-removed/${channel.id}/${dayOf(now)}`,
      'YouTube access was removed at Google',
      `Genfeed deletes this channel's YouTube data on ${dayOf(dueAt)} unless it is reconnected.`,
    );
  }

  private async revokeChannel(
    channel: ChannelRow,
    now: Date,
  ): Promise<RevokeOutcome> {
    const stored = channel.refreshToken ?? channel.accessToken;
    if (!stored || (await this.isConnectedElsewhere(channel))) return 'revoked';
    try {
      await this.revoke(EncryptionUtil.decrypt(stored));
      return 'revoked';
    } catch (error: unknown) {
      await this.alert(
        `youtube-revoke-failed/${channel.id}/${dayOf(now)}`,
        'YouTube access could not be revoked',
        'A member ended access to a channel and Google did not confirm the revoke. Genfeed tries again within 15 minutes; the data is deleted on its date either way.',
        error,
      );
      return error instanceof GoogleUnavailableError
        ? 'unavailable'
        : 'refused';
    }
  }

  /** Revoking removes the whole Google grant, so another connection keeps it. */
  private async isConnectedElsewhere(channel: ChannelRow): Promise<boolean> {
    if (!channel.externalId) return false;
    // tenant-scope-ignore: a Google grant belongs to the channel, across tenants
    const others = await this.prisma.credential.count({
      where: {
        dataDeletionDueAt: null,
        externalId: channel.externalId,
        id: { not: channel.id },
        isConnected: true,
        isDeleted: false,
        platform: PrismaPlatform.YOUTUBE,
      },
    });
    return others > 0;
  }

  private async revoke(token: string): Promise<void> {
    const response = await this.postToGoogle(GOOGLE_REVOKE_URL, { token });
    // `invalid_token` means Google no longer honours it, which is the goal.
    if (response.ok || (await readError(response)) === 'invalid_token') return;
    throw new Error(`Google revoke returned HTTP ${response.status}`);
  }

  private async isRemovedAtGoogle(refreshToken: string): Promise<boolean> {
    const clientId = this.config.get('GOOGLE_OAUTH_CLIENT_ID');
    const clientSecret = this.config.get('GOOGLE_OAUTH_CLIENT_SECRET');
    if (!clientId || !clientSecret) {
      throw new GoogleUnavailableError('Google OAuth is not configured');
    }
    const response = await this.postToGoogle(GOOGLE_TOKEN_URL, {
      client_id: String(clientId),
      client_secret: String(clientSecret),
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    if (response.ok) return false;
    const reason = await readError(response);
    if (reason === 'invalid_grant') return true;
    if (reason === 'invalid_client') {
      throw new GoogleUnavailableError('Google refused the OAuth client');
    }
    throw new Error(`Google token check returned HTTP ${response.status}`);
  }

  private async postToGoogle(
    url: string,
    form: Record<string, string>,
  ): Promise<Response> {
    const response = await fetch(url, {
      body: new URLSearchParams(form),
      method: 'POST',
      signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
    }).catch((error: unknown) => {
      throw new GoogleUnavailableError(getErrorMessage(error));
    });
    if (response.status === 429 || response.status >= 500) {
      throw new GoogleUnavailableError(
        `Google returned HTTP ${response.status}`,
      );
    }
    return response;
  }

  /** Emails the platform operators once per `deduplicationKey`. */
  /** Logs and emails once per key, however often the sweep finds it again. */
  private async alert(
    deduplicationKey: string,
    headline: string,
    summary: string,
    error?: unknown,
  ): Promise<void> {
    if (await this.isAlertRaised(deduplicationKey)) return;
    this.logger.error(headline, {
      context: this.context,
      deduplicationKey,
      ...(error ? { error: getErrorMessage(error) } : {}),
    });
    try {
      const recipients = await listOperatorEmails(this.prisma);
      if (recipients.length === 0) return;
      const appUrl = String(
        this.config.get('GENFEEDAI_APP_URL') ?? DEFAULT_APP_URL,
      );
      const html = buildSystemEmailHtml({
        appUrl,
        bodyHtml: buildAlertEmailBody({
          area: 'YouTube data',
          headline,
          label: deduplicationKey,
          summary,
          tone: 'warning',
        }),
        title: headline,
      });
      await this.activityRecorder.dispatch({
        deduplicationKey,
        messages: recipients.map((to) => ({
          destination: to,
          message: {
            action: 'send_email',
            payload: { html, subject: headline, to },
            type: 'email',
          },
        })),
        organizationId: null,
        source: { id: deduplicationKey, type: 'youtube_data_retention' },
        topic: 'operator.alerts',
      });
    } catch (alertError: unknown) {
      this.logger.error('YouTube data alert could not be sent', {
        context: this.context,
        deduplicationKey,
        error: getErrorMessage(alertError),
      });
    }
  }

  /** Unknown counts as not raised: a repeated line beats a missing one. */
  private async isAlertRaised(deduplicationKey: string): Promise<boolean> {
    try {
      // tenant-scope-ignore: operator alerts belong to no organization; one event by its unique key
      const raised = await this.prisma.notificationEvent.findUnique({
        select: { id: true },
        where: { deduplicationKey },
      });
      return raised !== null;
    } catch {
      return false;
    }
  }
}

function dayOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

async function readError(response: Response): Promise<string | undefined> {
  const body: unknown = await response.json().catch(() => null);
  return isRecord(body) && 'error' in body ? String(body.error) : undefined;
}
