import type {
  UnifiedAd,
  UnifiedAdSet,
  UnifiedCampaign,
  UnifiedEntityResults,
  UnifiedInsights,
} from '@genfeedai/contracts/interfaces';
import type { AdsGatewayService } from '@services/ads/ads-gateway.service';
import type { AdsAccountScope } from '@services/ads/ads-gateway.types';
import {
  isActiveStatus,
  MIN_RANKED_IMPRESSIONS,
  sumResults,
  toCreativeRow,
} from '@/features/ads/ads-manager.helpers';
import type {
  AdsBudgetRecommendation,
  AdsPauseRecommendation,
  AdsRecommendation,
} from '@/features/ads/props/ads-recommendations.props';

/** Advice always looks at the last seven full days, which leave out today. */
const ADVICE_RANGE = 'last_7d';
const ADVICE_DAYS = 7;
/** Below this the ads brought in less than they cost. */
const BREAK_EVEN_ROAS = 1;
const STRONG_ROAS = 2;
const WEAK_CTR_SHARE = 0.5;
const BUDGET_STEP = 0.2;
/**
 * The results must come from the budget that is set now. A budget changed in
 * the last days, here or on the platform, falls outside and gets no advice.
 */
const MIN_BUDGET_USE = 0.9;
const MAX_BUDGET_USE = 1.1;
/** The API reads at most this many ads by id at once. */
const ADS_PER_READ = 50;

interface AdsAdviceSource {
  ads: UnifiedAd[];
  adResults: UnifiedEntityResults[];
  adSetResults: UnifiedEntityResults[];
  adSets: UnifiedAdSet[];
  campaignResults: UnifiedEntityResults[];
  campaigns: UnifiedCampaign[];
}

function isRunning({
  endDate,
  status,
}: Pick<UnifiedCampaign, 'endDate' | 'status'>): boolean {
  return (
    isActiveStatus(status) &&
    !(endDate && new Date(endDate).getTime() <= Date.now())
  );
}

/** Enough views to judge by. */
function isSeen({ impressions }: UnifiedInsights): boolean {
  return impressions >= MIN_RANKED_IMPRESSIONS;
}

/** Whole amounts read better, and some currencies have nothing smaller. */
function roundBudget(amount: number): number {
  return amount >= 10 ? Math.round(amount) : Math.round(amount * 100) / 100;
}

/**
 * An ad that lost money. Without a reported return, one that few people click
 * and that brought no conversions.
 */
function getPauseReason(
  insights: UnifiedInsights,
  accountCtr: number | undefined,
): Pick<AdsPauseRecommendation, 'accountCtr'> | undefined {
  if (!isSeen(insights)) return undefined;
  if (insights.roas !== undefined)
    return insights.roas < BREAK_EVEN_ROAS ? {} : undefined;
  return !insights.conversions &&
    accountCtr !== undefined &&
    insights.ctr < accountCtr * WEAK_CTR_SHARE
    ? { accountCtr }
    : undefined;
}

function adviseBudget(
  level: AdsBudgetRecommendation['level'],
  item: UnifiedAdSet | UnifiedCampaign,
  results: UnifiedEntityResults[],
  parentName?: string,
): AdsBudgetRecommendation[] {
  const insights = results.find(
    ({ entityId }) => entityId === item.id,
  )?.insights;
  const from = item.dailyBudget;
  if (!from || !insights || insights.roas === undefined || !isSeen(insights))
    return [];
  const use = insights.spend / ADVICE_DAYS / from;
  if (use < MIN_BUDGET_USE || use > MAX_BUDGET_USE) return [];
  const isStrong = insights.roas >= STRONG_ROAS;
  if (!isStrong && insights.roas >= BREAK_EVEN_ROAS) return [];
  const to = roundBudget(from * (isStrong ? 1 + BUDGET_STEP : 1 - BUDGET_STEP));
  return [
    {
      from,
      kind: isStrong ? 'raise' : 'lower',
      level,
      parentName,
      row: { ...item, insights },
      to,
    },
  ];
}

/** What to change in one account, the most money first. */
export function getAdsRecommendations({
  ads,
  adResults,
  adSetResults,
  adSets,
  campaignResults,
  campaigns,
}: AdsAdviceSource): AdsRecommendation[] {
  const runningCampaigns = new Map(
    campaigns.filter(isRunning).map((item) => [item.id, item]),
  );
  const runningAdSets = new Map(
    adSets
      .filter(
        (item) => isRunning(item) && runningCampaigns.has(item.campaignId),
      )
      .map((item) => [item.id, item]),
  );
  const accountCtr = sumResults(adResults).ctr;
  const adsById = new Map(ads.map((ad) => [ad.id, ad]));

  const pauses = adResults.flatMap((result): AdsPauseRecommendation[] => {
    const ad = adsById.get(result.entityId);
    const adSet = ad && runningAdSets.get(ad.adSetId);
    const reason = getPauseReason(result.insights, accountCtr);
    if (!ad || !adSet || !reason || !isActiveStatus(ad.status)) return [];
    return [
      {
        ...reason,
        kind: 'pause',
        level: 'ad',
        parentName: adSet.name,
        row: { ...toCreativeRow(result, ad), insights: result.insights },
      },
    ];
  });
  const budgets = [
    ...[...runningCampaigns.values()].flatMap((item) =>
      adviseBudget('campaign', item, campaignResults),
    ),
    ...[...runningAdSets.values()].flatMap((item) =>
      adviseBudget(
        'adset',
        item,
        adSetResults,
        runningCampaigns.get(item.campaignId)?.name,
      ),
    ),
  ];
  return [...pauses, ...budgets].toSorted(
    (a, b) => b.row.insights.spend - a.row.insights.spend,
  );
}

/** Reads one Meta account and works out what to change in it. */
export async function loadAdsRecommendations(
  gateway: Pick<
    AdsGatewayService,
    'listAdsByIds' | 'listAdSets' | 'listCampaigns' | 'listResults'
  >,
  scope: AdsAccountScope,
  signal?: AbortSignal,
): Promise<AdsRecommendation[]> {
  const readResults = (level: 'ad' | 'adset' | 'campaign') =>
    gateway.listResults(scope, { datePreset: ADVICE_RANGE, level }, signal);
  const [campaigns, adSets, adResults, adSetResults, campaignResults] =
    await Promise.all([
      gateway.listCampaigns(scope, signal),
      gateway.listAdSets(scope, undefined, signal),
      readResults('ad'),
      readResults('adset'),
      readResults('campaign'),
    ]);
  const accountCtr = sumResults(adResults).ctr;
  const adIds = adResults
    .filter(({ insights }) => getPauseReason(insights, accountCtr))
    .map(({ entityId }) => entityId);
  const reads = Array.from(
    { length: Math.ceil(adIds.length / ADS_PER_READ) },
    (_, index) =>
      gateway.listAdsByIds(
        scope,
        adIds.slice(index * ADS_PER_READ, (index + 1) * ADS_PER_READ),
        signal,
      ),
  );
  return getAdsRecommendations({
    ads: (await Promise.all(reads)).flat(),
    adResults,
    adSetResults,
    adSets,
    campaignResults,
    campaigns,
  });
}
