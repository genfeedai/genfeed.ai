import { deleteStoredYoutubeData } from '@api/collections/credentials/services/youtube-stored-data-deletion.util';
import {
  CREDENTIAL_DISCONNECTING_EVENT,
  type CredentialDisconnectingEvent,
} from '@api/collections/credentials/utils/credential-disconnect.event';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { listOperatorEmails } from '@api/services/activity-recording/operator-recipients.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { CredentialPlatform as PrismaPlatform } from '@genfeedai/prisma';
import { buildSystemEmailHtml } from '@helpers/email/system-email.helper';
import { buildAlertEmailBody } from '@helpers/email/system-email-templates.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_TIMEOUT_MS = 10_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_APP_URL = 'https://app.genfeed.ai';
const BATCH_SIZE = 500;
const DELETION_TIMEOUT_MS = 120_000;

/** Disconnected in Genfeed: deleted on day 6, inside YouTube's 7 days. */
const YOUTUBE_DISCONNECT_DELETION_DAYS = 6;
/** Access removed at Google: inside YouTube's 30 days, with room for a late check. */
const YOUTUBE_REVOKED_DELETION_DAYS = 25;

type ChannelRow = {
  brandId: string | null;
  externalId: string | null;
  id: string;
  organizationId: string | null;
};

const CHANNEL_SELECT = {
  brandId: true,
  externalId: true,
  id: true,
  organizationId: true,
} as const;

/**
 * What happens to YouTube data when access ends. Only two things schedule a
 * deletion: the member disconnecting, and Google answering `invalid_grant`.
 * Any other failure deletes nothing and alerts the operators.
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
  ) {}

  /**
   * Runs before a disconnect clears the tokens: revokes the Google grant and
   * dates the deletion. Throws, so nothing changes, when Google could not be
   * told.
   */
  @OnEvent(CREDENTIAL_DISCONNECTING_EVENT, { suppressErrors: false })
  async prepareDisconnect(
    { credentialId }: CredentialDisconnectingEvent,
    now = new Date(),
  ): Promise<void> {
    // tenant-scope-ignore: the disconnect's caller authorized this credential id
    const credential = await this.prisma.credential.findFirst({
      select: { ...CHANNEL_SELECT, accessToken: true, refreshToken: true },
      where: {
        id: credentialId,
        isDeleted: false,
        platform: PrismaPlatform.YOUTUBE,
      },
    });
    const organizationId = credential?.organizationId;
    if (!organizationId || !credential.brandId || !credential.externalId)
      return;

    // Revoking removes the whole Google grant, so it waits while the same
    // channel is still connected somewhere else.
    // tenant-scope-ignore: a Google grant belongs to the channel, across tenants
    const otherConnections = await this.prisma.credential.count({
      where: {
        externalId: credential.externalId,
        id: { not: credential.id },
        isConnected: true,
        isDeleted: false,
        platform: PrismaPlatform.YOUTUBE,
      },
    });
    const token = credential.refreshToken ?? credential.accessToken;
    if (token && otherConnections === 0) {
      try {
        await this.revoke(EncryptionUtil.decrypt(token));
      } catch (error: unknown) {
        await this.alert(
          `youtube-revoke-failed/${credential.id}`,
          'YouTube access could not be revoked',
          'A member tried to disconnect and Google did not confirm the revoke. Nothing was changed or deleted; they were asked to try again.',
          error,
        );
        throw new ServiceUnavailableException(
          'YouTube did not confirm the disconnect. Try again in a few minutes.',
        );
      }
    }

    // sql-risk-audit: ignore bulk-write-tenant-review -- Bound to one organization by channelWhere; must include disconnected rows.
    // tenant-scope-ignore: channelWhere binds organizationId and must include disconnected rows
    await this.prisma.credential.updateMany({
      data: {
        dataDeletionDueAt: addDays(now, YOUTUBE_DISCONNECT_DELETION_DAYS),
      },
      where: channelWhere(organizationId, credential),
    });
  }

  /** The daily run: find access removed at Google, then delete what is due. */
  async runDaily(now = new Date()): Promise<void> {
    await this.checkLostConnections(now);
    await this.deleteDueData(now);
  }

  /** Asks Google why a channel stopped working. */
  async checkLostConnections(now = new Date()): Promise<void> {
    // tenant-scope-ignore: platform retention sweep over every tenant's channels
    const lost = await this.prisma.credential.findMany({
      orderBy: { updatedAt: 'asc' },
      select: { ...CHANNEL_SELECT, refreshToken: true },
      take: BATCH_SIZE,
      where: {
        dataDeletionDueAt: null,
        externalId: { not: null },
        isConnected: false,
        isDeleted: false,
        platform: PrismaPlatform.YOUTUBE,
      },
    });

    for (const credential of lost) {
      const { organizationId } = credential;
      if (!organizationId) continue;
      try {
        if (!credential.refreshToken) {
          throw new Error('No refresh token is stored');
        }
        const isRemoved = await this.isRemovedAtGoogle(
          EncryptionUtil.decrypt(credential.refreshToken),
        );
        if (!isRemoved) {
          throw new Error('Google still accepts the stored token');
        }
        // sql-risk-audit: ignore bulk-write-tenant-review -- Bound to one organization by channelWhere; must include disconnected rows.
        // tenant-scope-ignore: channelWhere binds organizationId and must include disconnected rows
        await this.prisma.credential.updateMany({
          data: {
            dataDeletionDueAt: addDays(now, YOUTUBE_REVOKED_DELETION_DAYS),
          },
          where: channelWhere(organizationId, credential),
        });
        await this.alert(
          `youtube-access-removed/${credential.id}`,
          'YouTube access was removed at Google',
          `Genfeed deletes this channel's YouTube data in ${YOUTUBE_REVOKED_DELETION_DAYS} days unless it is reconnected.`,
        );
      } catch (error: unknown) {
        await this.alert(
          `youtube-connection-check-failed/${credential.id}`,
          'A YouTube channel is disconnected for an unknown reason',
          'Genfeed could not confirm that access was removed at Google, so nothing is deleted. Check the connection.',
          error,
        );
      }
    }
  }

  /** Deletes channels whose date has passed and were not reconnected. */
  async deleteDueData(now = new Date()): Promise<void> {
    // tenant-scope-ignore: platform retention sweep over every tenant's channels
    const due = await this.prisma.credential.findMany({
      orderBy: { dataDeletionDueAt: 'asc' },
      select: CHANNEL_SELECT,
      take: BATCH_SIZE,
      where: {
        dataDeletionDueAt: { lte: now },
        platform: PrismaPlatform.YOUTUBE,
      },
    });
    const handled = new Set<string>();

    for (const credential of due) {
      const { organizationId } = credential;
      if (!organizationId || handled.has(credential.id)) continue;
      const where = channelWhere(organizationId, credential);
      try {
        // tenant-scope-ignore: channelWhere binds organizationId and must include disconnected rows
        const rows = await this.prisma.credential.findMany({
          select: { id: true, isConnected: true, isDeleted: true },
          take: BATCH_SIZE,
          where,
        });
        for (const row of rows) handled.add(row.id);
        if (rows.some((row) => row.isConnected && !row.isDeleted)) {
          // sql-risk-audit: ignore bulk-write-tenant-review -- Bound to one organization by channelWhere; must include disconnected rows.
          // tenant-scope-ignore: channelWhere binds organizationId and must include disconnected rows
          await this.prisma.credential.updateMany({
            data: { dataDeletionDueAt: null },
            where,
          });
          continue;
        }
        await this.prisma.$transaction(
          (tx) =>
            deleteStoredYoutubeData(
              tx,
              organizationId,
              rows.map(({ id }) => id),
            ),
          { timeout: DELETION_TIMEOUT_MS },
        );
      } catch (error: unknown) {
        await this.alert(
          `youtube-deletion-failed/${credential.id}/${now.toISOString().slice(0, 10)}`,
          'YouTube data deletion failed',
          'Nothing was deleted. Genfeed tries again tomorrow; YouTube allows 7 days after a disconnect and 30 after access is removed at Google.',
          error,
        );
      }
    }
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
      throw new Error('Google OAuth is not configured');
    }
    const response = await this.postToGoogle(GOOGLE_TOKEN_URL, {
      client_id: String(clientId),
      client_secret: String(clientSecret),
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    if (response.ok) return false;
    if ((await readError(response)) === 'invalid_grant') return true;
    throw new Error(`Google token check returned HTTP ${response.status}`);
  }

  private postToGoogle(
    url: string,
    form: Record<string, string>,
  ): Promise<Response> {
    return fetch(url, {
      body: new URLSearchParams(form),
      method: 'POST',
      signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
    });
  }

  /** Emails the platform operators once per `deduplicationKey`. */
  private async alert(
    deduplicationKey: string,
    headline: string,
    summary: string,
    error?: unknown,
  ): Promise<void> {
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
}

/** Every row of one channel in one brand, live or disconnected. */
function channelWhere(organizationId: string, channel: ChannelRow) {
  return {
    brandId: channel.brandId,
    organizationId,
    platform: PrismaPlatform.YOUTUBE,
    // A row Google never identified stands alone.
    ...(channel.externalId
      ? { externalId: channel.externalId }
      : { id: channel.id }),
  };
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

async function readError(response: Response): Promise<string | undefined> {
  const body: unknown = await response.json().catch(() => null);
  return typeof body === 'object' && body !== null && 'error' in body
    ? String(body.error)
    : undefined;
}
