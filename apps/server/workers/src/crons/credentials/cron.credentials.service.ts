import {
  CredentialRefreshRejectedException,
  CredentialRefreshTargetMissingException,
} from '@api/collections/credentials/credential-refresh-rejected.exception';
import {
  type CredentialDocument,
  SERVER_TOKENS,
  type ServerCredentialStore,
} from '@api/index';
import { isConnectFailure } from '@api/services/integrations/_shared/connect-failure.util';
import { FacebookService } from '@api/services/integrations/facebook/services/facebook.service';
import { GoogleAdsService } from '@api/services/integrations/google-ads/services/google-ads.service';
import { GoogleBusinessService } from '@api/services/integrations/google-business/services/google-business.service';
import { GoogleSearchConsoleService } from '@api/services/integrations/google-search-console/services/google-search-console.service';
import { OrganicSearchService } from '@api/services/integrations/google-search-console/services/organic-search.service';
import { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import { LinkedInService } from '@api/services/integrations/linkedin/services/linkedin.service';
import { PinterestService } from '@api/services/integrations/pinterest/services/pinterest.service';
import { RedditService } from '@api/services/integrations/reddit/services/reddit.service';
import { ThreadsService } from '@api/services/integrations/threads/services/threads.service';
import { TiktokService } from '@api/services/integrations/tiktok/services/tiktok.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import { isTransientDatabaseFailure } from '@api/shared/utils/transient-database-failure.util';
import {
  CredentialPlatform,
  fromPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import {
  CREDENTIAL_REFRESH_QUEUE,
  type CredentialRefreshJobData,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** A token expiring within this window is refreshed. */
const DEFAULT_REFRESH_LEAD_MS = HOUR_MS;

/**
 * Tokens that live for weeks get a window of days, so the hourly run has many
 * attempts before the token expires and a transient failure still leaves time
 * to retry. Threads tokens last 60 days and cannot be refreshed once expired.
 */
const LONG_LIVED_REFRESH_LEAD_MS: Partial<Record<CredentialPlatform, number>> =
  { [CredentialPlatform.THREADS]: 7 * DAY_MS };

/**
 * A connect failure on a job's last attempt is only a warning while the token
 * has at least this much life left: the hourly sweep tries again before it
 * expires, so nobody has to look at it.
 */
const SKIP_REPORT_WHEN_TOKEN_LASTS_MS = 90 * 60 * 1000;

/** Attempts per job, and the wait before the first retry (it doubles). */
const CREDENTIAL_REFRESH_ATTEMPTS = 3;
const CREDENTIAL_REFRESH_BACKOFF_MS = 60 * 1000;

interface TokenRefreshService {
  refreshToken(
    orgId: string,
    brandId: string,
    credentialId?: string,
  ): Promise<unknown>;
}

export interface RefreshResult {
  credentialId: unknown;
  success: boolean;
  error?: unknown;
}

function isFinalRefreshFailure(error: unknown): boolean {
  return (
    error instanceof CredentialRefreshRejectedException ||
    error instanceof CredentialRefreshTargetMissingException
  );
}

@Injectable()
export class CronCredentialsService {
  private readonly constructorName: string = String(this.constructor.name);
  private readonly platformRefreshers: Map<
    CredentialPlatform,
    TokenRefreshService
  >;

  constructor(
    private readonly logger: LoggerService,
    @Inject(SERVER_TOKENS.credentials)
    private readonly credentialsService: ServerCredentialStore,
    private readonly facebookService: FacebookService,
    private readonly googleAdsService: GoogleAdsService,
    private readonly googleBusinessService: GoogleBusinessService,
    private readonly instagramService: InstagramService,
    private readonly linkedInService: LinkedInService,
    private readonly pinterestService: PinterestService,
    private readonly redditService: RedditService,
    private readonly threadsService: ThreadsService,
    private readonly tiktokService: TiktokService,
    private readonly twitterService: TwitterService,
    private readonly youtubeService: YoutubeService,
    @InjectQueue(CREDENTIAL_REFRESH_QUEUE)
    private readonly refreshQueue: Queue<CredentialRefreshJobData>,
    private readonly searchConsole: GoogleSearchConsoleService,
    private readonly organicSearch: OrganicSearchService,
  ) {
    this.platformRefreshers = new Map<CredentialPlatform, TokenRefreshService>([
      [CredentialPlatform.FACEBOOK, this.facebookService],
      [CredentialPlatform.GOOGLE_ADS, this.googleAdsService],
      [CredentialPlatform.GOOGLE_SEARCH_CONSOLE, this.searchConsole],
      [CredentialPlatform.GOOGLE_BUSINESS, this.googleBusinessService],
      [CredentialPlatform.INSTAGRAM, this.instagramService],
      [CredentialPlatform.LINKEDIN, this.linkedInService],
      [CredentialPlatform.PINTEREST, this.pinterestService],
      [CredentialPlatform.REDDIT, this.redditService],
      [CredentialPlatform.THREADS, this.threadsService],
      [CredentialPlatform.TIKTOK, this.tiktokService],
      [CredentialPlatform.TWITTER, this.twitterService],
      [CredentialPlatform.YOUTUBE, this.youtubeService],
    ]);
  }

  /**
   * Run every hour. Finds the connected credentials whose token expires soon
   * and queues one refresh job for each. The database stays the source of
   * truth for what is due: a queue that lost its jobs costs one hourly tick,
   * and the job re-checks the credential before it refreshes anything.
   */
  async refreshExpiringTokens(): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${url} started`);

    try {
      const expiringCredentials = await this.findExpiringCredentials();

      if (expiringCredentials.length === 0) {
        this.logger.log(`${url} no credentials expiring soon`);
        return;
      }

      // One job per credential per hour: a sweep that runs twice in an hour
      // does not queue it twice, and one that failed all its attempts is tried
      // again by the next hour's sweep.
      const hour = Math.floor(Date.now() / HOUR_MS);
      await this.refreshQueue.addBulk(
        expiringCredentials.map((credential) => ({
          data: { credentialId: credential.id },
          name: 'refresh',
          opts: {
            attempts: CREDENTIAL_REFRESH_ATTEMPTS,
            backoff: {
              delay: CREDENTIAL_REFRESH_BACKOFF_MS,
              type: 'exponential',
            },
            jobId: `${credential.id}-${hour}`,
            removeOnComplete: 100,
            removeOnFail: 100,
          },
        })),
      );

      this.logger.log(`${url} completed`, {
        queued: expiringCredentials.length,
      });
    } catch (error: unknown) {
      this.logger.error(`${url} failed`, error);
    }
  }

  /**
   * One queued job. Reloads the credential, so a job that waited, or a
   * credential refreshed or disconnected since it was queued, is skipped.
   * Throws only for a failure worth another attempt; a refusal by the provider
   * or a credential that is gone is final.
   */
  async refreshQueuedCredential(
    credentialId: string,
    { isFinalAttempt = true }: { isFinalAttempt?: boolean } = {},
  ): Promise<void> {
    const url = `${this.constructorName} refreshQueuedCredential`;
    const credential = (await this.credentialsService.findOne({
      id: credentialId,
      isConnected: true,
      isDeleted: false,
    })) as CredentialDocument | null;

    if (!credential || !this.isRefreshDue(credential)) {
      return;
    }

    const result = await this.refreshCredential(credential, url, {
      isFinalAttempt,
    });
    if (
      !result.success &&
      result.error !== undefined &&
      !isFinalRefreshFailure(result.error)
    ) {
      throw result.error;
    }
  }

  /**
   * A connect failure, or a database failure that clears on its own (an expired
   * or unstartable transaction), on a token that outlives the next sweep needs
   * no report.
   */
  private canWaitForNextSweep(
    credential: CredentialDocument,
    error: unknown,
  ): boolean {
    if (
      !credential.accessTokenExpiry ||
      !(isConnectFailure(error) || isTransientDatabaseFailure(error))
    ) {
      return false;
    }
    return (
      credential.accessTokenExpiry.getTime() - Date.now() >=
      SKIP_REPORT_WHEN_TOKEN_LASTS_MS
    );
  }

  private isRefreshDue(credential: CredentialDocument): boolean {
    if (!credential.accessTokenExpiry) {
      return false;
    }
    const platform = fromPrismaCredentialPlatform(
      String(credential.platform ?? ''),
    );
    const leadMs =
      (platform && LONG_LIVED_REFRESH_LEAD_MS[platform]) ||
      DEFAULT_REFRESH_LEAD_MS;
    return credential.accessTokenExpiry.getTime() < Date.now() + leadMs;
  }

  /**
   * Every connected credential inside its platform's refresh window, the
   * soonest to expire first. The read is not capped: a cap left the credentials
   * past it unrefreshed, and ones that kept failing held their place.
   */
  private async findExpiringCredentials(): Promise<CredentialDocument[]> {
    const now = Date.now();
    const base = { isConnected: true, isDeleted: false } as const;
    const queries = [
      {
        ...base,
        accessTokenExpiry: {
          lt: new Date(now + DEFAULT_REFRESH_LEAD_MS),
          not: null,
        },
      },
      ...Object.entries(LONG_LIVED_REFRESH_LEAD_MS).map(
        ([platform, leadMs]) => ({
          ...base,
          accessTokenExpiry: { lt: new Date(now + leadMs), not: null },
          platform: platform as CredentialPlatform,
        }),
      ),
    ];

    const found = new Map<string, CredentialDocument>();
    for (const where of queries) {
      const result = await this.credentialsService.findAll(
        { where },
        { pagination: false, sort: { accessTokenExpiry: 1 } },
      );
      for (const credential of result.docs as CredentialDocument[]) {
        found.set(credential.id, credential);
      }
    }

    return [...found.values()].sort(
      (a, b) =>
        (a.accessTokenExpiry?.getTime() ?? 0) -
        (b.accessTokenExpiry?.getTime() ?? 0),
    );
  }

  /**
   * `isFinalAttempt: false` marks a queued attempt that will be retried: its
   * unexpected failure (a provider 5xx, a network timeout) is a warning, and
   * only the attempt that ends the job reports an error.
   */
  async refreshCredential(
    credential: CredentialDocument,
    url: string,
    { isFinalAttempt = true }: { isFinalAttempt?: boolean } = {},
  ): Promise<RefreshResult> {
    // Scalar FKs: the legacy `organization`/`brand` aliases are undefined
    // unless the query populated the relations, so this guard rejected
    // every credential and no token was ever refreshed.
    const orgId = credential.organizationId;
    const brandId = credential.brandId;

    if (!orgId || !brandId) {
      this.logger.warn(`${url} credential missing workspace scope`, {
        credentialId: credential.id,
      });
      return { credentialId: credential.id, success: false };
    }

    try {
      const platform = fromPrismaCredentialPlatform(
        String(credential.platform ?? ''),
      );
      const refresher = platform
        ? this.platformRefreshers.get(platform)
        : undefined;

      if (!refresher) {
        this.logger.warn(`${url} unknown platform for refresh`, {
          credentialId: credential.id,
          platform: credential.platform,
        });
        return { credentialId: credential.id, success: false };
      }

      // Refresh the exact credential: a brand can hold several accounts
      // on one platform, and the brand-wide lookup rejects that case.
      await refresher.refreshToken(orgId, brandId, credential.id);

      this.logger.log(`${url} refreshed token for ${credential.platform}`, {
        credentialId: credential.id,
      });

      return { credentialId: credential.id, success: true };
    } catch (error: unknown) {
      const context = {
        credentialId: credential.id,
        platform: credential.platform,
      };
      if (error instanceof CredentialRefreshRejectedException) {
        this.logger.warn(`${url} requires channel reconnection`, context);
      } else if (error instanceof CredentialRefreshTargetMissingException) {
        this.logger.warn(
          `${url} credential no longer exists, skipped`,
          context,
        );
      } else if (
        isFinalAttempt &&
        !this.canWaitForNextSweep(credential, error)
      ) {
        this.logger.error(`${url} failed to refresh token`, {
          ...context,
          error,
        });
      } else {
        this.logger.warn(`${url} failed to refresh token, will retry`, {
          ...context,
          error,
        });
      }

      return { credentialId: credential.id, error, success: false };
    }
  }

  async syncOrganicSearch() {
    const result = await this.credentialsService.findAll(
      {
        where: {
          platform: CredentialPlatform.GOOGLE_SEARCH_CONSOLE,
          isDeleted: false,
          isConnected: true,
        },
      },
      { pagination: false },
    );
    let completed = 0,
      failed = 0;
    for (const credential of result.docs as CredentialDocument[]) {
      const { userId, brandId, organizationId, externalId } = credential;
      if (!userId || !brandId || !organizationId || !externalId) continue;
      try {
        await this.organicSearch.review({
          organizationId,
          brandId,
          userId,
          siteUrl: externalId,
        });
        completed++;
      } catch {
        failed++;
        this.logger.warn('Search Console sync failed', {
          credentialId: credential.id,
        });
      }
    }
    return { completed, failed };
  }
}
