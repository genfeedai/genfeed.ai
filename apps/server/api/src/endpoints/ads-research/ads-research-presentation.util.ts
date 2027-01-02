import type { AdPerformanceDocument } from '@api/collections/ad-performance/schemas/ad-performance.schema';
import { toPlatformLabel } from '@api/endpoints/ads-research/ads-launch-goals.util';
import {
  AdsChannel,
  AdsPlatform,
  isAdsResearchPlatform,
  type UnifiedAd,
} from '@genfeedai/contracts/interfaces';
import type {
  AdPack,
  AdsResearchDetail,
  AdsResearchItem,
  AdsResearchLongevity,
  AdsResearchPlatform,
} from '@genfeedai/contracts/interfaces/integrations/ads-research.interface';
import { resolvePaidCreativeLongevity } from '@genfeedai/integrations/ads';

const PAUSED_STATUSES = new Set(['PAUSED', 'DISABLE']);
const ENDED_STATUSES = new Set(['ARCHIVED', 'DELETED', 'REMOVED']);

/** Google and TikTok rank campaigns; every other platform ranks single ads. */
export function ranksCampaigns(platform: AdsResearchPlatform): boolean {
  return platform === AdsPlatform.GOOGLE || platform === AdsPlatform.TIKTOK;
}

interface ConnectedItemParams {
  platform: AdsResearchPlatform;
  sourceId: string;
  name?: string;
  ad?: UnifiedAd;
  /** Creative shown for a campaign, which has none of its own. */
  creative?: UnifiedAd['creative'];
  /** Status of the ranked entity when it is a campaign and not one of `ad`. */
  status?: string;
  topInsights?: {
    spend: number;
    impressions: number;
    clicks: number;
    ctr: number;
    cpc: number;
    cpm: number;
    conversions?: number;
    revenue?: number;
    roas?: number;
    cpa?: number;
    dateStart: string;
    dateStop: string;
  };
  metricValue?: number;
  insightMetric?: string;
  credentialId: string;
  adAccountId: string;
  loginCustomerId?: string;
  channel?: AdsChannel;
}

/**
 * Says only what the account reported. An ad "performs well" when it returned
 * more than it cost; every other number is shown without a verdict.
 */
function buildConnectedExplanation(
  params: ConnectedItemParams,
  status: string | undefined,
): string {
  const isCampaign = !params.ad && ranksCampaigns(params.platform);
  const subject = isCampaign ? 'This campaign' : 'This ad';
  const account = `your connected ${toPlatformLabel(params.platform)} account`;
  const normalizedStatus = status?.toUpperCase() ?? '';
  const isPaused = PAUSED_STATUSES.has(normalizedStatus);
  const isStopped = isPaused || ENDED_STATUSES.has(normalizedStatus);
  const stoppedIntro = `${subject} is ${
    isPaused ? 'paused' : 'no longer running'
  } in ${account}.`;

  if (!params.topInsights) {
    const unknown =
      'results are not available here, so how well it performs is unknown.';
    return isStopped
      ? `${stoppedIntro} Its ${unknown}`
      : `${subject} is in ${account}. Its ${unknown}`;
  }

  const {
    clicks = 0,
    impressions = 0,
    roas = 0,
    spend = 0,
  } = params.topInsights;

  if (!(impressions > 0 || clicks > 0 || spend > 0)) {
    const noResults = 'there is nothing to judge its performance on yet.';
    return isStopped
      ? `${stoppedIntro} It has no reported results, so ${noResults}`
      : `${subject} has no reported results in ${account}, so ${noResults}`;
  }

  if (spend > 0 && roas > 1) {
    const returned = `returned ${roas.toFixed(2)}x its ad spend`;
    const advice =
      'Keep the core angle, tighten the promise, and adapt the proof for your brand before launch.';
    return isStopped
      ? `${stoppedIntro} It ${returned} in the reported period. ${advice}`
      : `${subject} is performing well in ${account}: it ${returned}. ${advice}`;
  }

  const results = `${impressions.toLocaleString('en-US')} impressions and ${clicks.toLocaleString('en-US')} clicks`;
  const caution =
    'These numbers alone do not show that it performs well, so check its results before you reuse the angle.';
  return isStopped
    ? `${stoppedIntro} It had ${results} in the reported period. ${caution}`
    : `${subject} had ${results} in ${account}. ${caution}`;
}

export function mapConnectedResearchItem(
  params: ConnectedItemParams,
): AdsResearchItem {
  const creative = params.ad?.creative ?? params.creative;
  const videoUrl =
    params.platform === AdsPlatform.GOOGLE && creative?.videoId
      ? `https://www.youtube.com/watch?v=${creative.videoId}`
      : undefined;
  const channel =
    params.platform === AdsPlatform.GOOGLE
      ? params.channel && params.channel !== AdsChannel.ALL
        ? params.channel
        : creative?.videoId
          ? AdsChannel.YOUTUBE
          : AdsChannel.SEARCH
      : AdsChannel.ALL;
  const status = params.ad?.status ?? params.status;

  return {
    accountId: params.adAccountId,
    accountName: `Connected ${toPlatformLabel(params.platform)} account`,
    adAccountId: params.adAccountId,
    body: creative?.body,
    channel,
    credentialId: params.credentialId,
    cta: creative?.callToAction,
    explanation: buildConnectedExplanation(params, status),
    headline: creative?.title,
    id: `connected:${params.platform}:${params.sourceId}`,
    imageUrls: creative?.imageUrl ? [creative.imageUrl] : [],
    landingPageUrl: creative?.linkUrl,
    loginCustomerId: params.loginCustomerId,
    metricLabel: params.insightMetric || 'performance',
    metrics: {
      clicks: params.topInsights?.clicks,
      conversions: params.topInsights?.conversions,
      cpc: params.topInsights?.cpc,
      cpm: params.topInsights?.cpm,
      ctr: params.topInsights?.ctr,
      impressions: params.topInsights?.impressions,
      performanceScore: params.metricValue,
      revenue: params.topInsights?.revenue,
      roas: params.topInsights?.roas,
      spend: params.topInsights?.spend,
    },
    metricValue: params.metricValue,
    patternSummary: [],
    platform: params.platform,
    previewUrl: creative?.imageUrl || videoUrl,
    source: 'my_accounts',
    sourceId: params.sourceId,
    sourceLabel: 'Connected account',
    status,
    title: params.name || params.ad?.name || 'Connected ad',
    videoUrls: videoUrl ? [videoUrl] : [],
  };
}

export function buildAdsResearchAdPack(params: {
  ad: AdsResearchDetail;
  brandName?: string;
  harnessNotes?: string;
  harnessNotice?: string;
  industry?: string;
  objective?: string;
  channel?: AdsChannel;
}): AdPack {
  const brandName = params.brandName || 'your brand';
  const objective =
    params.objective || params.ad.campaignObjective || 'Conversions';
  const channel = params.channel || params.ad.channel || AdsChannel.ALL;
  const sourceHeadline = params.ad.headline?.trim() || 'Main angle';
  const sourceBody = params.ad.body?.trim() || 'Strong proof-based ad copy';
  const sourceCta = params.ad.cta?.trim() || 'Learn more';
  const niche = params.industry || params.ad.industry || 'your niche';
  const harnessSuffix = params.harnessNotes
    ? `\n\nBRAND HARNESS:\n${params.harnessNotes}`
    : '';

  return {
    assetCreativeBrief: `Build a ${toPlatformLabel(
      params.ad.platform,
    )} creative for ${brandName} in ${niche}. Keep the main angle from "${sourceHeadline}", make the promise clearer, add brand-specific proof, and leave space for a direct CTA.${harnessSuffix}`,
    campaignRecipe: {
      budgetStrategy:
        params.ad.platform === AdsPlatform.GOOGLE
          ? 'Start with a paused daily budget and validate search intent before scale.'
          : 'Start with a paused daily budget and test 2-3 placement clusters before scale.',
      channel,
      objective,
      placements:
        params.ad.platform === AdsPlatform.GOOGLE
          ? channel === AdsChannel.YOUTUBE
            ? ['YouTube In-Feed', 'YouTube Shorts']
            : channel === AdsChannel.DISPLAY
              ? ['Display Network']
              : ['Google Search']
          : ['Facebook Feed', 'Instagram Feed', 'Stories'],
      platform: params.ad.platform,
      reviewStatus: 'review_required',
    },
    cta: sourceCta,
    headlines: [
      `${brandName}: ${sourceHeadline}`,
      `Why ${niche} buyers switch to ${brandName}`,
      `${brandName} without the usual ${niche} friction`,
    ],
    primaryText: `${sourceBody}\n\nAdapt this around ${brandName}, make the offer concrete for ${niche}, and tie every line back to the ${objective.toLowerCase()} goal.${harnessSuffix}`,
    targetingNotes: `Target ${niche} audiences already showing intent. Mirror the source angle, but replace broad claims with ${brandName}-specific proof, objections, and outcome language.`,
    ...(params.harnessNotice ? { notice: params.harnessNotice } : {}),
  };
}

export function buildAdsResearchExplanation(params: {
  platform: AdsResearchPlatform;
  industry?: string;
  ctr?: number;
  roas?: number;
  patterns: Array<{ label: string }>;
}): string {
  const subject = `This ${toPlatformLabel(params.platform)} ad${
    params.industry ? ` in the ${params.industry} niche` : ''
  }`;
  const signals: string[] = [];

  if (typeof params.ctr === 'number' && params.ctr > 0) {
    signals.push(`a ${params.ctr.toFixed(2)}% CTR`);
  }

  if (typeof params.roas === 'number' && params.roas > 0) {
    signals.push(`${params.roas.toFixed(2)}x ROAS`);
  }

  const sentences = [
    signals.length > 0
      ? `${subject} reports ${signals.join(' and ')}.`
      : `${subject} has no reported CTR or ROAS.`,
  ];

  if (params.patterns.length > 0) {
    sentences.push(
      `Patterns to reuse from similar ads: ${params.patterns
        .map((pattern) => pattern.label)
        .join(', ')}.`,
    );
  }

  return sentences.join(' ');
}

export function normalizeAdsResearchPlatform(
  platform: string,
): AdsResearchPlatform {
  const value = platform.trim().toLowerCase();
  if (isAdsResearchPlatform(value)) {
    return value;
  }
  // `google-ads` is the normalized ad-platform id transparency-archive
  // snapshots are stored with; `google_ads` is the connected-account spelling.
  if (value === 'google_ads' || value === 'google-ads') {
    return AdsPlatform.GOOGLE;
  }
  if (value === 'meta_ads' || value === 'facebook') {
    return AdsPlatform.META;
  }
  if (value === 'tiktok_ads') {
    return AdsPlatform.TIKTOK;
  }
  if (value === 'x_ads' || value === 'twitter') {
    return AdsPlatform.X;
  }
  return platform as AdsResearchPlatform;
}

function parseTimestamp(value: unknown): Date | undefined {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  }
  return undefined;
}

/** ISO timestamp of the day the archive snapshot was read, when recorded. */
export function resolveAdsItemObservedAt(
  item: AdPerformanceDocument,
): string | undefined {
  const parsed = parseTimestamp(item.researchObservedAt);
  return parsed ? parsed.toISOString() : undefined;
}

/** Positive integer version count reported by the archive, when disclosed. */
export function resolveAdsItemVersionCount(
  item: AdPerformanceDocument,
): number | undefined {
  const raw = item.versionCount;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
    return undefined;
  }
  return raw;
}

/**
 * Turn the run dates an archive published into a persistence score measured up
 * to the day the archive was read (`researchObservedAt`), never wall-clock
 * today, so stale snapshots cannot silently age into "proven" ads (#12361).
 *
 * When `researchObservedAt` is missing, falls back to a past
 * `presentationEndDate` (consistent with `ads-discovery.service.ts`) and
 * otherwise returns `undefined`.
 */
export function resolveAdsItemLongevity(
  item: AdPerformanceDocument,
): AdsResearchLongevity | undefined {
  const startDate = item.presentationStartDate as string | undefined;
  const endDate = item.presentationEndDate as string | undefined;
  const observedAt = parseTimestamp(item.researchObservedAt);

  if (observedAt) {
    return (
      resolvePaidCreativeLongevity(
        {
          isHalted: item.isHalted === true,
          presentationEndDate: endDate,
          presentationStartDate: startDate,
        },
        observedAt,
      ) ?? undefined
    );
  }

  const parsedStart = parseTimestamp(startDate);
  const parsedEnd = parseTimestamp(endDate);
  if (
    parsedStart &&
    parsedEnd &&
    parsedEnd.getTime() >= parsedStart.getTime() &&
    parsedEnd.getTime() <= Date.now()
  ) {
    return (
      resolvePaidCreativeLongevity(
        {
          isHalted: true,
          presentationEndDate: endDate,
          presentationStartDate: startDate,
        },
        parsedEnd,
      ) ?? undefined
    );
  }

  return undefined;
}
