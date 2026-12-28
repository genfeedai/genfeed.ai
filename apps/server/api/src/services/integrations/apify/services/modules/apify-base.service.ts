import { UPLOAD_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ByokProviderFactoryService } from '@api/services/byok/byok-provider-factory.service';
import { CacheService } from '@api/services/cache/cache.service';
import { ProviderCreditReporter } from '@api/services/integrations/_shared/provider-credit-reporter';
import {
  ApifyAccountLimitSuspension,
  ApifyActorRun,
  ApifyActorRunResponse,
} from '@api/services/integrations/apify/interfaces/apify.interfaces';
import {
  APIFY_ACTOR_NOT_FOUND_STATUS,
  APIFY_ACTOR_RUN_TIMEOUT_HOLD_MS,
  ApifyActorAvailabilityTracker,
  ApifyActorRunTimeoutException,
  ApifyActorUnavailableException,
  isApifyActorDeferral,
  isApifyStartAccepted,
} from '@api/services/integrations/apify/utils/apify-actor-availability.util';
import {
  currentApifyCaller,
  UNATTRIBUTED_APIFY_CALLER,
} from '@api/services/integrations/apify/utils/apify-caller.context';
import {
  ApifyAccountSuspendedException,
  describeApifyError,
  isApifyAccountLimitError,
  isTransientApifyReadError,
} from '@api/services/integrations/apify/utils/apify-error.util';
import { ViralScoringUtil } from '@api/services/integrations/apify/utils/viral-scoring.util';
import { ByokProvider } from '@genfeedai/contracts';
import { sleep } from '@genfeedai/helpers/async/sleep';
import { extractHashtags } from '@genfeedai/utils/server';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import {
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const ACTOR_PATH_PATTERN = /^[^/~]+\/[^/~]+$/;

type ApifyActorRegistration = {
  capability: string;
  mode: 'fallback_only' | 'temporarily_apify_primary';
};

/**
 * Apify Actor IDs for different platforms.
 * These are community or official actors from the Apify Store.
 */
export const APIFY_ACTOR_IDS = {
  INSTAGRAM_COMMENT_SCRAPER: 'apify/instagram-comment-scraper',

  // Instagram scrapers
  INSTAGRAM_HASHTAG: 'apify/instagram-hashtag-scraper',
  INSTAGRAM_POST_SCRAPER: 'apify/instagram-post-scraper',
  INSTAGRAM_SCRAPER: 'apify/instagram-scraper',

  // LinkedIn scrapers
  LINKEDIN_PROFILE_SCRAPER: 'curious_coder/linkedin-profile-scraper',

  // TikTok scrapers
  TIKTOK_COMMENT_SCRAPER: 'clockworks/tiktok-comments-scraper',
  TIKTOK_SCRAPER: 'clockworks/tiktok-scraper',
  TIKTOK_USER_SCRAPER: 'clockworks/tiktok-profile-scraper',

  // Twitter/X scrapers
  TWITTER_TRENDS: 'automation-lab/twitter-trends-scraper',
};

/**
 * Production allowlist and migration inventory for every actor Genfeed can
 * start with the hosted token. Keeping this beside the only HTTP execution
 * boundary makes an unknown direct actor call fail before it can spend money.
 */
const APIFY_ACTOR_REGISTRY: Readonly<Record<string, ApifyActorRegistration>> = {
  'apify/facebook-ads-scraper': {
    capability: 'meta.paid-creative-discovery',
    mode: 'temporarily_apify_primary',
  },
  'apify/instagram-comment-scraper': {
    capability: 'instagram.comments',
    mode: 'fallback_only',
  },
  'apify/instagram-hashtag-scraper': {
    capability: 'instagram.public-hashtag-discovery',
    mode: 'temporarily_apify_primary',
  },
  'apify/instagram-post-scraper': {
    capability: 'instagram.post-lookup',
    mode: 'fallback_only',
  },
  'apify/instagram-scraper': {
    capability: 'instagram.public-and-scoped-social-read',
    mode: 'temporarily_apify_primary',
  },
  'automation-lab/twitter-trends-scraper': {
    capability: 'x.public-trend-discovery',
    mode: 'fallback_only',
  },
  'lexis-solutions/tiktok-ads-scraper': {
    capability: 'tiktok.paid-creative-discovery',
    mode: 'temporarily_apify_primary',
  },
  'clockworks/tiktok-comments-scraper': {
    capability: 'tiktok.comments',
    mode: 'fallback_only',
  },
  'clockworks/tiktok-profile-scraper': {
    capability: 'tiktok.profile-and-account-content',
    mode: 'fallback_only',
  },
  'clockworks/tiktok-scraper': {
    capability: 'tiktok.public-and-scoped-social-read',
    mode: 'temporarily_apify_primary',
  },
  'curious_coder/linkedin-profile-scraper': {
    capability: 'linkedin.public-creator-ingestion',
    mode: 'temporarily_apify_primary',
  },
  'lexis-solutions/google-ads-scraper': {
    capability: 'google.paid-creative-discovery',
    mode: 'temporarily_apify_primary',
  },
};

/**
 * ApifyBaseService
 *
 * Shared utilities for all Apify platform sub-services.
 * Provides actor execution, polling, API token management, and metrics helpers.
 */
@Traced()
@Injectable()
export class ApifyBaseService {
  /**
   * How long to hold off calls for an account that reported a usage limit.
   * Short enough that scraping resumes on its own once the owner raises the
   * limit or the billing period rolls over, long enough that an exhausted
   * account is not hammered on every scheduled run.
   */
  static readonly ACCOUNT_LIMIT_SUSPENSION_MS = 15 * 60 * 1000;

  /** The shared hosted-token suspension is visible to every process. */
  private static readonly SUSPENSION_CACHE_PREFIX = 'apify:account-limit:';

  /** One operator alert per window, however many processes hit the limit. */
  private static readonly ALERT_WINDOW_MS = 6 * 60 * 60 * 1000;

  private static readonly HOSTED_SCOPE = 'hosted';

  /**
   * One billed pull feeds every dataset built from the same source. A refresh
   * runs at 00:15 and 12:15, so six hours keeps each tick on its own pull.
   */
  private static readonly SHARED_RUN_CACHE_PREFIX = 'apify:shared-run:';
  private static readonly SHARED_RUN_TTL_SECONDS = 6 * 60 * 60;
  private static readonly SHARED_EMPTY_RUN_TTL_SECONDS = 60 * 60;

  private readonly sharedRuns = new Map<string, Promise<unknown[]>>();

  private readonly apiUrl = 'https://api.apify.com/v2';
  private readonly constructorName: string = String(this.constructor.name);
  private readonly actorPathPattern = ACTOR_PATH_PATTERN;

  /**
   * Usage-limit suspensions keyed by token scope, so one organization's
   * exhausted BYOK account never blocks the hosted token or another org.
   */
  private readonly actorAvailability = new ApifyActorAvailabilityTracker();

  private readonly accountLimitSuspensions = new Map<
    string,
    ApifyAccountLimitSuspension
  >();

  /** The Apify actor ids, shared with the trend health incidents that name them. */
  readonly ACTORS = APIFY_ACTOR_IDS;

  constructor(
    private readonly configService: ConfigService,
    readonly loggerService: LoggerService,
    private readonly httpService: HttpService,
    @Optional()
    private readonly byokProviderFactory?: ByokProviderFactoryService,
    @Optional() private readonly cacheService?: CacheService,
    @Optional() private readonly activityRecorder?: ActivityRecorderService,
    @Optional() private readonly creditAlerts?: ProviderCreditReporter,
  ) {}

  /**
   * Get API token from config.
   * Returns null if not configured (graceful fallback).
   */
  getApiToken(): string | null {
    const token = this.configService.get('APIFY_API_TOKEN');
    if (!token) {
      this.loggerService.warn(
        `${this.constructorName} APIFY_API_TOKEN is not configured — Apify calls will be skipped`,
      );
      return null;
    }
    return token;
  }

  /**
   * Run one scrape and let every caller in the same refresh reuse its items.
   * Concurrent callers join the run in flight; later ones read the cached
   * items. A scrape that throws is not cached, so the caller's failure
   * handling and the account-limit breaker still see the error.
   */
  async shareRun<T>(key: string, scrape: () => Promise<T[]>): Promise<T[]> {
    const held = await this.readSharedRun<T>(key);
    if (held) return held;

    const inFlight = this.sharedRuns.get(key) as Promise<T[]> | undefined;
    if (inFlight) return inFlight;

    const run = (async () => {
      const items = await scrape();
      await this.cacheService?.set(
        `${ApifyBaseService.SHARED_RUN_CACHE_PREFIX}${key}`,
        items,
        {
          tags: ['trends', 'apify-shared-run'],
          ttl: items.length
            ? ApifyBaseService.SHARED_RUN_TTL_SECONDS
            : ApifyBaseService.SHARED_EMPTY_RUN_TTL_SECONDS,
        },
      );
      return items;
    })().finally(() => this.sharedRuns.delete(key));
    this.sharedRuns.set(key, run);
    return run;
  }

  /** The items a shared run already holds, or null. Never starts a run. */
  async readSharedRun<T>(key: string): Promise<T[] | null> {
    if (!this.cacheService) return null;
    return (
      (await this.cacheService.get<T[]>(
        `${ApifyBaseService.SHARED_RUN_CACHE_PREFIX}${key}`,
      )) ?? null
    );
  }

  /**
   * Run an Apify actor and wait for results.
   * Returns empty array if no API token is configured.
   */
  async runActor<T>(actorId: string, input: object): Promise<T[]> {
    const token = this.getApiToken();
    if (!token) {
      return [];
    }

    return this.executeActor<T>({
      actorId,
      failureLabel: `${this.constructorName}.runActor failed for ${actorId}`,
      input,
      scope: ApifyBaseService.HOSTED_SCOPE,
      token,
    });
  }

  /**
   * Resolve the token for a research collection. `hosted-only` and
   * `byok-only` never fall across accounts, so a retry cannot bill a
   * different token than the run it is trying to recover.
   */
  async resolveCollectionToken(
    orgId: string,
    mode: 'byok-only' | 'hosted-only' | 'prefer-byok',
  ): Promise<{ source: 'byok' | 'hosted'; token: string } | null> {
    if (mode !== 'hosted-only' && this.byokProviderFactory) {
      const resolution = await this.byokProviderFactory.resolveProvider(
        orgId,
        ByokProvider.APIFY,
      );
      if (resolution.source === 'byok' && resolution.apiKey) {
        return { source: 'byok', token: resolution.apiKey };
      }
    }
    if (mode === 'byok-only') return null;
    const token = this.getApiToken();
    return token ? { source: 'hosted', token } : null;
  }

  assertRegisteredHostedActor(actorId: string): void {
    if (this.configService.get('NODE_ENV') !== 'production') return;
    if (this.resolveActorRegistration(actorId)) return;
    this.loggerService.error(
      `${this.constructorName} blocked unregistered hosted Apify actor ${actorId}`,
    );
    throw new ServiceUnavailableException(
      `Apify actor ${actorId} is not registered for hosted production execution`,
    );
  }

  /**
   * The one line every started Apify run leaves, whichever path started it
   * (this class or the paid research runner). The run id is the key into the
   * Apify console's usage and cost view; the caller says who asked. A run from
   * an entry point that never named itself is logged as a warning.
   */
  logRunStarted(run: { actorId: string; runId: string; scope: string }): void {
    const caller = currentApifyCaller();
    if (run.scope === ApifyBaseService.HOSTED_SCOPE)
      void this.creditAlerts?.recovered('apify');
    const message = `${this.constructorName} started Apify run ${run.runId}`;
    const fields = { ...run, caller };
    if (caller === UNATTRIBUTED_APIFY_CALLER) {
      this.loggerService.warn(message, fields);
    } else {
      this.loggerService.log(message, fields);
    }
  }

  /**
   * The line a run leaves when it ends: its item count and cost, so a week of
   * spend per caller can be read from the logs. A run that ends with nothing
   * is a warning, because Apify reports it as succeeded.
   */
  logRunFinished(run: {
    actorId: string;
    costUsd?: number;
    /** Unknown when the run ended without its dataset being read. */
    items?: number;
    runId: string;
    scope: string;
    status: string;
  }): void {
    const message = `${this.constructorName} Apify run ${run.runId} finished with status ${run.status}${run.items === undefined ? '' : ` and ${run.items} items`}`;
    const fields = { ...run, caller: currentApifyCaller() };
    if (run.items === 0 && run.status === 'SUCCEEDED') {
      this.loggerService.warn(
        `${this.constructorName} Apify run ${run.runId} returned zero items`,
        fields,
      );
    }
    this.loggerService.log(message, fields);
  }

  /**
   * Shared actor execution: refuse to call an account that is already known to
   * be over its usage limit, then start the run, wait for it, and read the
   * dataset.
   */
  private async executeActor<T>({
    actorId,
    failureLabel,
    input,
    scope,
    token,
  }: {
    actorId: string;
    failureLabel: string;
    input: object;
    scope: string;
    token: string;
  }): Promise<T[]> {
    const registration = this.resolveActorRegistration(actorId);
    if (scope === ApifyBaseService.HOSTED_SCOPE) {
      this.assertRegisteredHostedActor(actorId);
    }

    // Apify's own account usage limit is the only spend brake; the
    // account-limit suspension below stops calls once Apify reports it.
    await this.assertCollectionAdmission(scope);

    const capability = registration?.capability ?? 'an unregistered actor';
    const holdUntil = this.actorAvailability.getHoldUntil(scope, actorId);
    if (holdUntil !== null) {
      throw new ApifyActorUnavailableException(
        capability,
        holdUntil,
        this.actorAvailability.isNotFound(scope, actorId),
      );
    }

    const url = this.buildActorRunUrl(actorId);

    const caller = currentApifyCaller();
    this.loggerService.log(
      `${this.constructorName} starting governed Apify actor`,
      {
        actorId,
        caller,
        capability: registration?.capability ?? 'unclassified_non_production',
        mode: registration?.mode ?? 'unclassified_non_production',
        scope,
      },
    );

    let accepted = false;
    try {
      // The shared axios interceptor reports every rejected status as an
      // error, so handle payment and missing-actor refusals here.
      const runResponse = await firstValueFrom(
        this.httpService.post<ApifyActorRunResponse>(url, input, {
          headers: this.buildAuthHeaders(token),
          validateStatus: isApifyStartAccepted,
        }),
      );
      if (runResponse.status === 402) {
        this.rejectPaymentRequired(scope, actorId, capability, {
          response: runResponse,
        });
      }
      if (runResponse.status === APIFY_ACTOR_NOT_FOUND_STATUS) {
        const until = this.actorAvailability.markUnavailable(scope, actorId);
        this.loggerService.warn(
          `${this.constructorName} Apify rejected the start of the ${capability} actor with 404; not retrying until ${new Date(until).toISOString()}`,
          { actorId, caller, scope },
        );
        throw new ApifyActorUnavailableException(capability, until);
      }

      const runId = runResponse.data.data.id;
      accepted = true;
      const datasetId = runResponse.data.data.defaultDatasetId;
      this.logRunStarted({ actorId, runId, scope });

      const completedRun = await this.waitForRun(runId, token);
      if (completedRun.status !== 'SUCCEEDED') {
        throw new ServiceUnavailableException(
          `Actor run ${runId} ended with status: ${completedRun.status}`,
        );
      }

      const datasetUrl = `${this.apiUrl}/datasets/${datasetId}/items`;
      const datasetResponse = await firstValueFrom(
        this.httpService.get<T[]>(datasetUrl, {
          headers: this.buildAuthHeaders(token),
          timeout: UPLOAD_HTTP_TIMEOUT_MS,
        }),
      );

      const items = datasetResponse.data;
      this.logRunFinished({
        actorId,
        costUsd: completedRun.usageTotalUsd,
        items: items.length,
        runId,
        scope,
        status: completedRun.status,
      });
      return items;
    } catch (error: unknown) {
      if (
        error instanceof ApifyActorUnavailableException ||
        error instanceof ApifyAccountSuspendedException
      ) {
        throw error;
      }

      if (error instanceof ApifyActorRunTimeoutException) {
        // Apify is slow for this actor: stop the run it is still billing,
        // leave the actor alone for a while, and let the caller degrade.
        await this.abortRun(error.runId, token);
        const until = this.actorAvailability.markUnavailable(
          scope,
          actorId,
          Date.now(),
          APIFY_ACTOR_RUN_TIMEOUT_HOLD_MS,
          false,
        );
        this.loggerService.warn(
          `${this.constructorName} Apify run for the ${capability} actor did not finish in ${error.maxWaitMs}ms; aborted, not retrying until ${new Date(until).toISOString()}`,
          { actorId, caller, runId: error.runId, scope },
        );
        throw error;
      }

      if (isApifyAccountLimitError(error)) {
        this.recordAccountLimit(scope, actorId, error, !accepted);
        throw error;
      }

      this.loggerService.error(failureLabel, error);
      throw error;
    }
  }

  /**
   * Log a failed Apify call. An account-limit refusal or a held-off call is
   * not a bug in the caller, so it gets one line without a stack trace; the
   * suspension itself was already announced once by `recordAccountLimit`.
   */
  logFailure(label: string, error: unknown): void {
    if (error instanceof ApifyAccountSuspendedException) {
      this.loggerService.debug(`${label} skipped: ${error.message}`);
      return;
    }

    if (isApifyActorDeferral(error)) {
      this.loggerService.warn(`${label} skipped: ${(error as Error).message}`);
      return;
    }

    if (isApifyAccountLimitError(error)) {
      this.loggerService.warn(
        `${label} (Apify refused the call: ${describeApifyError(error)})`,
      );
      return;
    }

    // A paid run still going when the wait ended is accounted for by the
    // recovery sweep and retried by the caller; it is not a failure to alert on.
    if (
      error instanceof ServiceUnavailableException &&
      error.message === 'research_collection_recovery_pending'
    ) {
      this.loggerService.warn(`${label} (collection run still pending)`);
      return;
    }

    this.loggerService.error(label, error);
  }

  async assertCollectionAdmission(scope: string): Promise<void> {
    const suspension =
      this.getActiveAccountLimitSuspension(scope) ??
      (await this.readSharedSuspension(scope));
    if (suspension) throw this.buildAccountLimitException(suspension);
  }

  recordCollectionFailure(
    scope: string,
    actorId: string,
    error: unknown,
    phase: 'submission' | 'other' = 'other',
  ): void {
    if (isApifyAccountLimitError(error))
      this.recordAccountLimit(scope, actorId, error, phase === 'submission');
  }

  /**
   * Returns the live suspension for a token scope, clearing it once expired.
   */
  private getActiveAccountLimitSuspension(
    scope: string,
  ): ApifyAccountLimitSuspension | null {
    const suspension = this.accountLimitSuspensions.get(scope);
    if (!suspension) {
      return null;
    }

    if (Date.now() >= suspension.suspendedUntilMs) {
      this.accountLimitSuspensions.delete(scope);
      return null;
    }

    return suspension;
  }

  private rejectPaymentRequired(
    scope: string,
    actorId: string,
    capability: string,
    refusal: unknown,
  ): never {
    if (isApifyAccountLimitError(refusal)) {
      throw this.buildAccountLimitException(
        this.recordAccountLimit(scope, actorId, refusal, true),
      );
    }
    // An actor may require a separate subscription. Keep other actors available.
    const until = this.actorAvailability.markUnavailable(
      scope,
      actorId,
      Date.now(),
      ApifyBaseService.ACCOUNT_LIMIT_SUSPENSION_MS,
      false,
    );
    this.loggerService.warn('Apify actor requires payment', {
      actorId,
      caller: currentApifyCaller(),
      scope,
      until,
    });
    throw new ApifyActorUnavailableException(capability, until, false);
  }

  /**
   * Record a usage-limit refusal and surface it as one actionable line rather
   * than an anonymous axios stack on every scheduled call.
   */
  private recordAccountLimit(
    scope: string,
    actorId: string,
    error: unknown,
    submission: boolean,
  ): ApifyAccountLimitSuspension {
    const suspendedUntilMs =
      Date.now() + ApifyBaseService.ACCOUNT_LIMIT_SUSPENSION_MS;

    const suspension = {
      reason: describeApifyError(error),
      suspendedUntilMs,
    };
    this.accountLimitSuspensions.set(scope, suspension);
    void this.shareSuspension(scope, suspension);
    if (submission && scope === ApifyBaseService.HOSTED_SCOPE)
      void this.creditAlerts?.refused('apify');
    void this.alertOperators(scope, suspension);

    this.loggerService.error(
      `${this.constructorName} Apify rejected ${actorId} for the "${scope}" token — ${describeApifyError(error)}. Apify calls on this token are suspended until ${new Date(suspendedUntilMs).toISOString()}; raise the account usage limit or upgrade the plan to restore scraping.`,
      undefined,
      { actorId, scope, suspendedUntilMs },
    );
    return suspension;
  }

  private buildAccountLimitException(
    suspension: ApifyAccountLimitSuspension,
  ): ApifyAccountSuspendedException {
    return new ApifyAccountSuspendedException(
      suspension.reason,
      suspension.suspendedUntilMs,
    );
  }

  /**
   * Publish the suspension so a restarted or sibling process skips the probe
   * call instead of finding out with its own 403.
   */
  private async shareSuspension(
    scope: string,
    suspension: ApifyAccountLimitSuspension,
  ): Promise<void> {
    if (!this.cacheService) return;
    const ttl = Math.max(
      1,
      Math.ceil((suspension.suspendedUntilMs - Date.now()) / 1000),
    );
    await this.cacheService.set(
      `${ApifyBaseService.SUSPENSION_CACHE_PREFIX}${scope}`,
      suspension,
      { ttl },
    );
  }

  private async readSharedSuspension(
    scope: string,
  ): Promise<ApifyAccountLimitSuspension | null> {
    if (!this.cacheService) return null;
    const shared = await this.cacheService.get<ApifyAccountLimitSuspension>(
      `${ApifyBaseService.SUSPENSION_CACHE_PREFIX}${scope}`,
    );
    if (!shared || shared.suspendedUntilMs <= Date.now()) return null;
    this.accountLimitSuspensions.set(scope, shared);
    return shared;
  }

  /**
   * One operator alert naming Apify as the cause. Only the hosted token pages
   * operators: an exhausted BYOK account is the customer's to fix. The
   * deduplication key buckets by window, so every process and the 15 minute
   * re-probe collapse into a single alert per window.
   */
  private async alertOperators(
    scope: string,
    suspension: ApifyAccountLimitSuspension,
  ): Promise<void> {
    if (scope !== ApifyBaseService.HOSTED_SCOPE || !this.activityRecorder) {
      return;
    }

    const now = Date.now();
    const window = Math.floor(now / ApifyBaseService.ALERT_WINDOW_MS);
    const retryAt = new Date(suspension.suspendedUntilMs).toISOString();
    try {
      await this.activityRecorder.dispatch({
        deduplicationKey: `apify-account-limit/hosted/${window}`,
        messages: [
          {
            destination: null,
            message: {
              action: 'ingestion_health',
              payload: {
                card: {
                  color: 0xef4444,
                  description: `Apify rejected the hosted token (${suspension.reason}). Trends, reply-bot X search, warm-up research and the Instagram/TikTok scrapers are paused and retry from ${retryAt}. Raise the monthly usage limit or upgrade the plan in the Apify console (Billing).`,
                  title: 'Apify is out of budget',
                },
                prompt: [
                  '# Fix Apify out-of-budget suspension',
                  '',
                  'Repository: genfeedai/genfeed.ai.',
                  '',
                  '## Context',
                  `- Reason: ${suspension.reason}`,
                  `- Automatic retry after: ${retryAt}`,
                  '- Affected: trends, reply-bot X search, warm-up research, Instagram/TikTok scrapers',
                  '',
                  '## Verify',
                  '1. Inspect recent Apify actor runs and usage to see which actor or job drove the spend spike.',
                  '2. Check whether any scraper loop or high-volume retry is burning budget unexpectedly.',
                  '3. Summarize what caused the limit hit and whether the operator should raise the Apify billing limit or throttle a job.',
                  '',
                  '## Rules',
                  '- Read first, prepare second. Wait for the operator to confirm before any production write or billing change.',
                ].join('\n'),
              },
              type: 'discord',
            },
          },
        ],
        occurredAt: new Date(now),
        organizationId: null,
        source: { id: 'hosted', type: 'apify_account_limit' },
        topic: 'operator.alerts',
      });
    } catch (alertError: unknown) {
      this.loggerService.warn(
        `${this.constructorName} could not send the Apify out-of-budget alert: ${describeApifyError(alertError)}`,
      );
    }
  }

  /**
   * Wait for an actor run to complete
   */
  private async waitForRun(
    runId: string,
    token: string,
    maxWaitMs: number = 120000,
  ): Promise<ApifyActorRun> {
    const startTime = Date.now();
    const pollIntervalMs = 5000;
    let lastReadError: unknown;

    while (Date.now() - startTime < maxWaitMs) {
      const statusUrl = `${this.apiUrl}/actor-runs/${runId}`;
      try {
        const response = await firstValueFrom(
          this.httpService.get<ApifyActorRunResponse>(statusUrl, {
            headers: this.buildAuthHeaders(token),
          }),
        );

        lastReadError = undefined;
        const status = response.data.data.status;

        if (['SUCCEEDED', 'FAILED', 'ABORTED', 'TIMED-OUT'].includes(status)) {
          return response.data.data;
        }
      } catch (error: unknown) {
        if (!isTransientApifyReadError(error)) throw error;
        lastReadError = error;
        this.loggerService.warn(
          `${this.constructorName} could not read Apify run ${runId}; checking again`,
          { error: describeApifyError(error) },
        );
      }

      // Wait before polling again
      await sleep(pollIntervalMs);
    }

    if (lastReadError) {
      // Apify stopped answering, which does not show that the actor is slow.
      // Stop the run it may still bill, but do not hold the actor off.
      await this.abortRun(runId, token);
      throw lastReadError;
    }

    throw new ApifyActorRunTimeoutException(runId, maxWaitMs);
  }

  /**
   * Ask Apify to stop a run that overran the wait budget. Best effort: a run
   * that already finished answers 4xx, and any failure only means it stops on
   * its own limits.
   */
  private async abortRun(runId: string, token: string): Promise<void> {
    try {
      await firstValueFrom(
        this.httpService.post(
          `${this.apiUrl}/actor-runs/${runId}/abort`,
          {},
          {
            headers: this.buildAuthHeaders(token),
            validateStatus: (status: number) => status < 500,
          },
        ),
      );
    } catch (error: unknown) {
      this.loggerService.warn(
        `${this.constructorName} could not abort Apify run ${runId}`,
        { error: describeApifyError(error) },
      );
    }
  }

  buildActorRunUrl(actorId: string): string {
    return `${this.apiUrl}/acts/${this.normalizeActorId(actorId)}/runs`;
  }

  normalizeActorId(actorId: string): string {
    if (this.actorPathPattern.test(actorId)) {
      return encodeURIComponent(actorId.replace('/', '~'));
    }

    return encodeURIComponent(actorId);
  }

  private resolveActorRegistration(
    actorId: string,
  ): ApifyActorRegistration | undefined {
    const canonicalActorId = actorId.includes('~')
      ? actorId.replace('~', '/')
      : actorId;
    return APIFY_ACTOR_REGISTRY[canonicalActorId];
  }

  private buildAuthHeaders(token: string): Record<string, string> {
    return {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  }

  /**
   * Calculate engagement metrics for video content
   * Reused across all platform normalization methods
   */
  calculateEngagementMetrics(
    viewCount: number,
    likeCount: number,
    commentCount: number,
    shareCount: number,
    publishedAt?: Date,
  ): {
    engagementRate: number;
    velocity: number;
    viralScore: number;
  } {
    const hoursOld = publishedAt
      ? (Date.now() - publishedAt.getTime()) / (1000 * 60 * 60)
      : 24;

    return ViralScoringUtil.calculateVideoMetrics({
      commentCount,
      hoursAgo: hoursOld,
      likeCount,
      shareCount,
      viewCount,
    });
  }

  /**
   * Calculate virality score based on engagement metrics
   */
  calculateViralityScore(views: number, engagement: number): number {
    return ViralScoringUtil.calculateViralityScore(views, engagement);
  }

  /**
   * Calculate growth rate as a percentage.
   *
   * When previousValue is provided, returns real percentage growth:
   *   ((current - previous) / previous) * 100
   *
   * When only currentValue is available (no historical snapshot),
   * uses a volume-based heuristic that normalizes the value
   * into a 0-100 scale based on engagement thresholds.
   */
  calculateGrowthRate(currentValue: number, previousValue?: number): number {
    if (previousValue !== undefined && previousValue > 0) {
      return Math.round(((currentValue - previousValue) / previousValue) * 100);
    }

    if (previousValue !== undefined && previousValue === 0) {
      return currentValue > 0 ? 100 : 0;
    }

    // No historical data: estimate using volume-based thresholds.
    // Low volume (<1k) = low growth signal, high volume (>1M) = strong signal.
    if (currentValue <= 0) {
      return 0;
    }

    const thresholds = [
      { maxGrowth: 10, min: 0 },
      { maxGrowth: 25, min: 1000 },
      { maxGrowth: 45, min: 10000 },
      { maxGrowth: 65, min: 100000 },
      { maxGrowth: 85, min: 1000000 },
      { maxGrowth: 100, min: 10000000 },
    ];

    for (let i = thresholds.length - 1; i >= 0; i--) {
      if (currentValue >= thresholds[i].min) {
        return thresholds[i].maxGrowth;
      }
    }

    return 0;
  }

  /**
   * Extract hashtags from text
   */
  extractHashtags(text: string): string[] {
    return extractHashtags(text);
  }
}
