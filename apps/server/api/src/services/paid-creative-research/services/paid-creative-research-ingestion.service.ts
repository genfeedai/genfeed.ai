import { AdPerformanceService } from '@api/collections/ad-performance/services/ad-performance.service';
import { AdWatchedAdvertisersService } from '@api/collections/ad-watched-advertisers/services/ad-watched-advertisers.service';
import { buildPaidCreativeReferenceClassification } from '@api/collections/trends/utils/trend-source-classification.util';
import { AutonomousProducerInstallService } from '@api/collections/workflows/autonomous-producers/autonomous-producer-install.service';
import type { WorkflowSchedulePrincipal } from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { ResearchScanLimitReachedException } from '@api/helpers/exceptions/research-scan-limit/research-scan-limit.exception';
import type {
  PaidCreativeIngestionErrorCode,
  PaidCreativeIngestionResult,
  PaidCreativePlatformReadiness,
} from '@api/services/paid-creative-research/interfaces/paid-creative-research.interface';
import { PaidCreativeProviderRegistry } from '@api/services/paid-creative-research/providers/paid-creative-provider.registry';
import { ResearchAccessService } from '@api/services/research-access/research-access.service';
import type { ResearchAccessDecision } from '@api/services/research-access/research-paid-access';
import { ResearchScanService } from '@api/services/research-access/research-scan.service';
import type {
  NormalizedPaidCreativeRecord,
  PaidCreativePlatform,
} from '@genfeedai/integrations/ads';
import {
  isPaidCreativePlatform,
  partitionPaidCreativeMediaUrls,
  resolvePaidCreativeProvider,
} from '@genfeedai/integrations/ads';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

/** Ads pulled per advertiser per run. Transparency archives are long tails. */
const DEFAULT_CREATIVE_LIMIT = 50;

/**
 * Minimum gap between manual polls of one advertiser. A poll that actually ran
 * an archive actor is billed, so repeating it inside this window is refused.
 */
const MANUAL_POLL_COOLDOWN_MS = 10 * 60 * 1000;

export type WatchedAdvertiserScope = {
  advertiserHandle: string;
  advertiserName?: string | null;
  brandId: string | null;
  externalAdvertiserId: string | null;
  id: string;
  organizationId: string;
  platform: string;
};

export type PaidCreativeIngestionOptions = {
  brandId?: string;
  countries?: string[];
  limit?: number;
  platform?: PaidCreativePlatform;
  /**
   * `manual`: a person asked for this poll, so the scan limit admits it with
   * or without a plan. `scheduled` (the default): the daily workflow, which
   * runs only for an organization on a plan and spends one of its scans.
   */
  trigger?: 'manual' | 'scheduled';
};

/**
 * Tenant-owned persistence boundary for competitor paid-creative research
 * across every ad platform (#3537).
 *
 * One watched advertiser is one snapshot key. Each run replaces that
 * advertiser's snapshot inside `AdPerformanceService.replaceResearchSnapshot`,
 * which is transactional, concurrency-guarded, and scoped to the tenant —
 * research rows never enter the cross-organization public corpus, because
 * every `researchSource` written here is in `PAID_CREATIVE_RESEARCH_SOURCES`.
 *
 * An unavailable provider marks the existing rows stale rather than deleting
 * them or reporting an empty archive: "we could not look" and "the competitor
 * is running nothing" are different facts and the operator sees which one.
 */
@Traced()
@Injectable()
export class PaidCreativeResearchIngestionService {
  private readonly logContext = 'PaidCreativeResearchIngestionService';

  constructor(
    private readonly adPerformanceService: AdPerformanceService,
    private readonly adWatchedAdvertisersService: AdWatchedAdvertisersService,
    private readonly loggerService: LoggerService,
    private readonly providerRegistry: PaidCreativeProviderRegistry,
    private readonly researchAccessService: ResearchAccessService,
    private readonly autonomousProducerInstallService: AutonomousProducerInstallService,
    private readonly researchScanService: ResearchScanService,
  ) {}

  assertCollectionAccess(
    organizationId: string,
  ): Promise<ResearchAccessDecision> {
    return this.researchAccessService.decide(organizationId);
  }

  getReadiness(
    organizationId: string,
  ): Promise<PaidCreativePlatformReadiness[]> {
    return this.providerRegistry.getReadiness(organizationId);
  }

  async discoverAdvertisers(
    organizationId: string,
    options: PaidCreativeIngestionOptions = {},
  ): Promise<WatchedAdvertiserScope[]> {
    return (await this.adWatchedAdvertisersService.findAllByAccount(
      organizationId,
      options.brandId,
      options.platform,
    )) as WatchedAdvertiserScope[];
  }

  /**
   * Poll one watched advertiser on demand, outside the scheduled workflow.
   *
   * Scoped to the caller's organization (and brand when the session has one).
   * With a `principal`, a successful poll also installs the daily workflow.
   * Any attempt, including a blocked or failed one, starts a 10-minute
   * cooldown: a fetch that fails can still have spent an archive actor, and
   * the claim is taken before the fetch so concurrent requests cannot all run.
   */
  async pollWatchedAdvertiser(
    organizationId: string,
    advertiserId: string,
    scope: { brandId?: string; principal?: WorkflowSchedulePrincipal } = {},
  ): Promise<PaidCreativeIngestionResult> {
    const advertiser = (await this.adWatchedAdvertisersService.findOne({
      id: advertiserId,
      isDeleted: false,
      organizationId,
    })) as WatchedAdvertiserScope | null;

    if (
      !advertiser ||
      (scope.brandId && advertiser.brandId !== scope.brandId)
    ) {
      throw new NotFoundException('Watched advertiser');
    }

    const isClaimed = await this.adWatchedAdvertisersService.claimManualPoll(
      advertiser.id,
      organizationId,
      MANUAL_POLL_COOLDOWN_MS,
    );
    if (!isClaimed) {
      throw new HttpException(
        'This advertiser was polled a few minutes ago. Try again shortly.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const result = await this.ingestOne(organizationId, advertiser, {
      trigger: 'manual',
    });
    // The daily rescan is a plan's, so a poll by an organization without one
    // does not opt it in.
    if (
      result.status === 'success' &&
      scope.principal &&
      (await this.assertCollectionAccess(organizationId)).isAllowed
    ) {
      await this.installDailyPolling(organizationId, scope.principal);
    }

    return result;
  }

  /**
   * A successful poll proves the organization is activated (collection access
   * passed), so it opts the organization in to the daily check. An existing
   * install, including a paused or deleted one, is kept as the tenant left it,
   * and a failed install never fails the poll.
   */
  private async installDailyPolling(
    organizationId: string,
    principal: WorkflowSchedulePrincipal,
  ): Promise<void> {
    try {
      await this.autonomousProducerInstallService.installOnOptIn({
        organizationId,
        principal,
        producer: 'paidCreativeResearch',
      });
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.logContext} daily polling install failed for ${organizationId}`,
        error,
      );
    }
  }

  async ingestOne(
    organizationId: string,
    advertiser: WatchedAdvertiserScope,
    options: PaidCreativeIngestionOptions,
  ): Promise<PaidCreativeIngestionResult> {
    const platform = isPaidCreativePlatform(advertiser.platform)
      ? advertiser.platform
      : undefined;
    if (!platform) {
      return this.markUnavailable(
        organizationId,
        advertiser,
        advertiser.platform,
        null,
        'paid_creative_platform_unsupported',
      );
    }

    // A person's poll is admitted by the scan limit, plan or not. Only a
    // plan's scheduled rescan needs the plan, and an unreadable plan fails
    // both closed.
    const access = await this.assertCollectionAccess(organizationId);
    if (
      !access.isAllowed &&
      (options.trigger !== 'manual' ||
        access.reason === 'research_subscription_unverified')
    ) {
      return this.denyCollection(
        organizationId,
        advertiser,
        platform,
        access.reason === 'research_subscription_unverified'
          ? 'research_subscription_unverified'
          : 'research_paid_access_required',
      );
    }

    const adapter = this.providerRegistry.resolve(platform);
    const readiness = await adapter.getReadiness(organizationId);
    if (!readiness.available) {
      return this.markUnavailable(
        organizationId,
        advertiser,
        platform,
        resolvePaidCreativeProvider(platform),
        readiness.blockers[0] ?? 'paid_creative_source_unavailable',
      );
    }

    const observedAt = new Date();
    const snapshotId = `${advertiser.id}:${observedAt.toISOString()}`;

    let creatives: NormalizedPaidCreativeRecord[];
    try {
      // One poll of one competitor is one scan, however many archive runs
      // (one per country) it takes. The scan is reserved before the first.
      creatives = await this.researchScanService.runScan(
        {
          library: 'ads',
          organizationId,
          subjectKey: advertiser.id,
        },
        () =>
          adapter.fetchCreatives({
            ...(options.countries ? { countries: options.countries } : {}),
            limit: options.limit ?? DEFAULT_CREATIVE_LIMIT,
            externalAdvertiserId: advertiser.externalAdvertiserId ?? undefined,
            mode: 'advertiser',
            organizationId,
            platform,
            query:
              platform === 'tiktok'
                ? (advertiser.advertiserName ?? advertiser.advertiserHandle)
                : (advertiser.externalAdvertiserId ??
                  advertiser.advertiserHandle),
          }),
      );
    } catch (error: unknown) {
      if (error instanceof ResearchScanLimitReachedException) {
        // Not a failure of the archive and not a reason to mark the last
        // snapshot stale: the limit refused the scan before it started.
        return {
          advertiserId: advertiser.id,
          errorCode: 'research_scan_limit_reached',
          nextScanAt: error.nextAvailableAt.toISOString(),
          platform,
          recordCount: 0,
          status: 'unavailable',
        };
      }
      const accessCode = collectionAccessErrorCode(error);
      if (accessCode) {
        return this.denyCollection(
          organizationId,
          advertiser,
          platform,
          accessCode,
        );
      }
      if (isUnreconciledStartError(error)) {
        // The hosted collection's own start could not be confirmed or ruled
        // out within its recovery window (see ResearchCollectionRunner). It
        // is neither a confirmed source outage nor an access problem, so it
        // gets its own error code rather than the generic
        // paid_creative_source_unavailable — the operator-facing copy for it
        // tells the user it is safe to retry.
        return this.markUnavailable(
          organizationId,
          advertiser,
          platform,
          resolvePaidCreativeProvider(platform),
          'research_collection_start_unreconciled',
        );
      }
      this.loggerService.error(
        `${this.logContext} fetch failed for advertiser ${advertiser.id}`,
        error,
      );

      return this.markUnavailable(
        organizationId,
        advertiser,
        platform,
        resolvePaidCreativeProvider(platform),
        'paid_creative_source_unavailable',
      );
    }

    return this.storeSnapshot(
      organizationId,
      advertiser,
      platform,
      creatives,
      observedAt,
      snapshotId,
    );
  }

  /** Replaces the competitor's snapshot with what the scan found and records the outcome. */
  private async storeSnapshot(
    organizationId: string,
    advertiser: WatchedAdvertiserScope,
    platform: PaidCreativePlatform,
    creatives: NormalizedPaidCreativeRecord[],
    observedAt: Date,
    snapshotId: string,
  ): Promise<PaidCreativeIngestionResult> {
    try {
      const replacement =
        await this.adPerformanceService.replaceResearchSnapshot({
          expectedBrandId: advertiser.brandId,
          observedAt,
          organizationId,
          records: creatives.map((creative) =>
            this.toSnapshotRecord(
              creative,
              advertiser,
              platform,
              observedAt,
              snapshotId,
            ),
          ),
          researchSource: resolvePaidCreativeProvider(platform),
          snapshotId,
          snapshotKey: advertiser.id,
        });

      await this.recordOutcome(advertiser.id, organizationId, {
        freshnessState: replacement.recordCount === 0 ? 'empty' : 'fresh',
        recordCount: replacement.recordCount,
        snapshotId,
        status: 'success',
      });

      return {
        advertiserId: advertiser.id,
        platform,
        recordCount: replacement.recordCount,
        status: 'success',
      };
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.logContext} snapshot replacement failed for advertiser ${advertiser.id}`,
        error,
      );

      return this.markUnavailable(
        organizationId,
        advertiser,
        platform,
        resolvePaidCreativeProvider(platform),
        'paid_creative_snapshot_write_failed',
        'error',
      );
    }
  }

  /**
   * Build the `AdPerformance` row for one normalized creative. Metrics a
   * transparency archive does not disclose stay absent — never zero — so a
   * downstream reader can tell "not disclosed" from "measured as none".
   */
  private toSnapshotRecord(
    creative: NormalizedPaidCreativeRecord,
    advertiser: WatchedAdvertiserScope,
    platform: PaidCreativePlatform,
    observedAt: Date,
    snapshotId: string,
  ): Record<string, unknown> {
    const parsedDate = creative.date ? new Date(creative.date) : undefined;
    const date =
      parsedDate && !Number.isNaN(parsedDate.getTime())
        ? parsedDate
        : undefined;
    const { imageUrls, videoUrls } = partitionPaidCreativeMediaUrls(
      creative.creativeMediaUrls,
    );
    const provider = resolvePaidCreativeProvider(platform);

    return {
      adPlatform: creative.platform,
      advertiserHandle:
        creative.advertiserHandle ?? advertiser.advertiserHandle,
      advertiserName: creative.advertiserName,
      bodyText: creative.bodyText,
      brandId: advertiser.brandId ?? undefined,
      campaignStatus: creative.campaignStatus,
      clicks: creative.clicks,
      conversions: creative.conversions,
      cpa: creative.cpa,
      cpc: creative.cpc,
      cpm: creative.cpm,
      creativeContent: creative.creativeContent,
      creativeMediaUrls: creative.creativeMediaUrls,
      ctaText: creative.ctaText,
      ctr: creative.ctr,
      currency: creative.currency,
      dataConfidence: creative.dataConfidence,
      date,
      estimatedReach: creative.estimatedReach,
      externalAccountId:
        creative.externalAccountId ||
        advertiser.externalAdvertiserId ||
        advertiser.advertiserHandle,
      externalAdId: creative.externalAdId,
      fundingEntity: creative.fundingEntity,
      granularity: creative.granularity,
      headlineText: creative.headlineText,
      imageUrls: creative.imageUrls ?? imageUrls,
      impressions: creative.impressions,
      isHalted: creative.isHalted,
      landingPageUrl: creative.landingPageUrl,
      organizationId: advertiser.organizationId,
      performanceScore: creative.performanceScore,
      presentationEndDate: creative.presentationEndDate,
      presentationStartDate: creative.presentationStartDate,
      reachEstimateMax: creative.reachEstimateMax,
      reachEstimateMin: creative.reachEstimateMin,
      researchFreshnessState: 'fresh',
      researchObservedAt: observedAt,
      researchSnapshotId: snapshotId,
      researchSnapshotKey: advertiser.id,
      researchSource: provider,
      scope: 'organization',
      /**
       * The same `paid_creative_reference` contract Discovery applies to trend
       * sources, carried on the snapshot so provider, advertiser, and freshness
       * read identically whichever surface loads the row.
       */
      sourceClassification: buildPaidCreativeReferenceClassification({
        adFormat: creative.adFormat,
        capturedAt: observedAt,
        creativeType: creative.creativeType,
        platform,
        provider,
        sourceAuthor: creative.advertiserHandle ?? advertiser.advertiserHandle,
        sourceTimestamp: creative.presentationStartDate ?? date,
        sourceTopic: creative.advertiserName ?? advertiser.advertiserHandle,
      }),
      spend: creative.spend,
      targetingCountries: creative.targetingCountries,
      targetingCriteria: creative.targetingCriteria,
      usagePolicy: creative.usagePolicy,
      ...(typeof creative.versionCount === 'number'
        ? { versionCount: creative.versionCount }
        : {}),
      videoUrls: creative.videoUrls ?? videoUrls,
    };
  }

  private async denyCollection(
    organizationId: string,
    advertiser: WatchedAdvertiserScope,
    platform: string,
    errorCode: PaidCreativeIngestionErrorCode,
  ): Promise<PaidCreativeIngestionResult> {
    await this.recordOutcome(advertiser.id, organizationId, {
      errorCode,
      freshnessState: 'unavailable',
      status: 'unavailable',
    });
    return {
      advertiserId: advertiser.id,
      errorCode,
      platform,
      recordCount: 0,
      status: 'unavailable',
    };
  }

  /**
   * Keep the previous snapshot but stop presenting it as current. The stale
   * transition is scoped to `researchSource`, so a failed Meta run leaves an
   * advertiser's TikTok or X snapshot alone.
   */
  private async markUnavailable(
    organizationId: string,
    advertiser: WatchedAdvertiserScope,
    platform: string,
    researchSource: string | null,
    errorCode: PaidCreativeIngestionErrorCode,
    status: 'error' | 'unavailable' = 'unavailable',
  ): Promise<PaidCreativeIngestionResult> {
    if (researchSource) {
      await this.adPerformanceService.markResearchSnapshotStale(
        organizationId,
        advertiser.id,
        researchSource,
      );
    }

    await this.recordOutcome(advertiser.id, organizationId, {
      errorCode,
      freshnessState: 'unavailable',
      status,
    });

    return {
      advertiserId: advertiser.id,
      errorCode,
      platform,
      recordCount: 0,
      status,
    };
  }

  /**
   * Freshness bookkeeping is reporting, not the run itself: a failure to write
   * it must not turn a completed ingestion into an error.
   */
  private async recordOutcome(
    advertiserId: string,
    organizationId: string,
    result: Parameters<AdWatchedAdvertisersService['recordIngestionResult']>[2],
  ): Promise<void> {
    try {
      await this.adWatchedAdvertisersService.recordIngestionResult(
        advertiserId,
        organizationId,
        result,
      );
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.logContext} status update failed for advertiser ${advertiserId}`,
        error,
      );
    }
  }
}

function collectionAccessErrorCode(
  error: unknown,
): 'research_paid_access_required' | 'research_subscription_unverified' | null {
  if (!(error instanceof ServiceUnavailableException)) return null;
  // getResponse() returns the createBody-wrapped { message, error, statusCode }
  // object in this Nest version, not the raw string passed to the
  // constructor, so comparing it to a string here was always false and
  // denyCollection never ran for either code. error.message reliably holds
  // the exact string (see the same fix in apify-ads.service.ts's
  // runAdsActor).
  const { message } = error;
  if (
    message === 'research_paid_access_required' ||
    message === 'research_subscription_unverified'
  ) {
    return message;
  }
  return null;
}

function isUnreconciledStartError(error: unknown): boolean {
  return (
    error instanceof ServiceUnavailableException &&
    error.message === 'research_collection_start_unreconciled'
  );
}
