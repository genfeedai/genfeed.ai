import {
  AdsPlatform,
  type ICredential,
  type UnifiedAd,
  type UnifiedAdAccount,
  type UnifiedEntityResults,
  type UnifiedInsights,
} from '@genfeedai/contracts/interfaces';
import type { AdsGatewayService } from '@services/ads/ads-gateway.service';
import {
  getCredentialAdsPlatform,
  MIN_RANKED_IMPRESSIONS,
  rankAdResults,
  toCreativeRow,
} from '@/features/ads/ads-manager.helpers';
import type {
  AdsOverviewAccount,
  AdsOverviewAccounts,
  AdsOverviewAd,
  AdsOverviewAds,
  AdsOverviewPeriods,
  AdsOverviewReport,
} from '@/features/ads/props/ads-overview.props';
import type { SeriesChartDataPoint } from '@/props/analytics/series-chart.props';

/** Each account takes several requests; platforms limit how many we may make. */
export const MAX_OVERVIEW_ACCOUNTS = 12;

/** The ranges with a full period before them to compare to. */
export const ADS_OVERVIEW_DAYS = {
  last_7d: 7,
  last_14d: 14,
  last_30d: 30,
  last_90d: 90,
} as const;

export type AdsOverviewRange = keyof typeof ADS_OVERVIEW_DAYS;

const HIGHLIGHTED_ADS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const toDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/** Full UTC days ending yesterday, like the platform reports, and as many before. */
export function getOverviewPeriods(
  range: AdsOverviewRange,
  now: number,
): AdsOverviewPeriods {
  const days = ADS_OVERVIEW_DAYS[range];
  const daysAgo = (count: number) => toDay(now - count * DAY_MS);
  return {
    current: { since: daysAgo(days), until: daysAgo(1) },
    previous: { since: daysAgo(days * 2), until: daysAgo(days + 1) },
  };
}

/** The ad accounts all logins reach, each once however many logins share it. */
export async function loadOverviewAccounts(
  gateway: Pick<AdsGatewayService, 'listAccounts'>,
  logins: ICredential[],
  signal?: AbortSignal,
): Promise<AdsOverviewAccounts> {
  const reads = await Promise.allSettled(
    logins.map(async (login) => {
      const platform = getCredentialAdsPlatform(login);
      if (!platform) return [];
      const accounts = await gateway.listAccounts(platform, login.id, signal);
      return accounts.map((account) => toOverviewAccount(account, login.id));
    }),
  );
  signal?.throwIfAborted();
  const accounts = new Map<string, AdsOverviewAccount>();
  const failedPlatforms = new Set<AdsPlatform>();
  reads.forEach((read, index) => {
    if (read.status === 'fulfilled') {
      for (const entry of read.value)
        if (!accounts.has(entry.key)) accounts.set(entry.key, entry);
      return;
    }
    const platform = getCredentialAdsPlatform(logins[index]);
    if (platform) failedPlatforms.add(platform);
  });
  return {
    accounts: [...accounts.values()],
    failedPlatforms: [...failedPlatforms],
  };
}

/** The query that opens another ads page on this account. */
export function toAccountQuery(
  { account, scope }: AdsOverviewAccount,
  choices: Record<string, string>,
): string {
  return new URLSearchParams({
    account: account.id,
    credential: scope.credentialId,
    ...choices,
  }).toString();
}

function toOverviewAccount(
  account: UnifiedAdAccount,
  credentialId: string,
): AdsOverviewAccount {
  return {
    account,
    key: `${account.platform}:${account.id}`,
    scope: {
      adAccountId: account.id,
      credentialId,
      ...(account.loginCustomerId
        ? { loginCustomerId: account.loginCustomerId }
        : {}),
      platform: account.platform,
    },
  };
}

/** One failed read never hides what the other accounts returned. */
export async function loadOverviewReports(
  gateway: Pick<AdsGatewayService, 'listDailyResults' | 'listResults'>,
  accounts: AdsOverviewAccount[],
  { current, previous }: AdsOverviewPeriods,
  signal?: AbortSignal,
): Promise<AdsOverviewReport[]> {
  const reports = await Promise.all(
    accounts.map(async ({ key, scope }): Promise<AdsOverviewReport> => {
      const read = (timeRange: AdsOverviewPeriods['current']) =>
        gateway.listResults(scope, { level: 'campaign', timeRange }, signal);
      const isDaily = reportsByDay(scope.platform);
      const [now, before, daily] = await Promise.allSettled([
        read(current),
        read(previous),
        isDaily
          ? gateway.listDailyResults(scope, { timeRange: current }, signal)
          : [],
      ]);
      return {
        current: settledValue(now),
        daily: isDaily ? settledValue(daily) : undefined,
        key,
        previous: settledValue(before),
      };
    }),
  );
  signal?.throwIfAborted();
  return reports;
}

function settledValue<T>(result: PromiseSettledResult<T>): T | undefined {
  return result.status === 'fulfilled' ? result.value : undefined;
}

/** X only reports days in the account's own time zone, a week at a time. */
export function reportsByDay(platform: AdsPlatform): boolean {
  return platform !== AdsPlatform.X;
}

/** Amounts in different currencies are never added up, so one is shown. */
export function pickOverviewCurrency(
  accounts: AdsOverviewAccount[],
  chosen?: string,
): { currencies: string[]; currency?: string } {
  const counts = new Map<string, number>();
  for (const { account } of accounts)
    counts.set(account.currency, (counts.get(account.currency) ?? 0) + 1);
  const currencies = [...counts.keys()].toSorted(
    (a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b),
  );
  return {
    currencies,
    currency: currencies.find((item) => item === chosen) ?? currencies[0],
  };
}

/** One point per day of the period and one value per platform. */
export function toDailySeries(
  entries: { daily: UnifiedInsights[]; platform: AdsPlatform }[],
  metric: 'clicks' | 'spend',
  { since, until }: AdsOverviewPeriods['current'],
): SeriesChartDataPoint[] {
  const points = new Map<string, SeriesChartDataPoint>();
  for (
    let time = Date.parse(since);
    time <= Date.parse(until);
    time += DAY_MS
  ) {
    const day = toDay(time);
    // Without a zone the chart reads this as local midnight, so the same day.
    points.set(day, { date: `${day}T00:00:00` });
  }
  for (const { daily, platform } of entries)
    for (const row of daily) {
      const point = points.get(row.dateStart);
      if (point) point[platform] = Number(point[platform] ?? 0) + row[metric];
    }
  return [...points.values()];
}

/** The ads people click most and least, among those seen often enough. */
export async function loadOverviewAds(
  gateway: Pick<AdsGatewayService, 'listAdsByIds' | 'listResults'>,
  accounts: AdsOverviewAccount[],
  { current }: AdsOverviewPeriods,
  signal?: AbortSignal,
): Promise<AdsOverviewAds> {
  const reads = await Promise.allSettled(
    accounts.map(({ scope }) =>
      gateway.listResults(scope, { level: 'ad', timeRange: current }, signal),
    ),
  );
  signal?.throwIfAborted();
  const failedKeys: string[] = [];
  const candidates: {
    entry: AdsOverviewAccount;
    result: UnifiedEntityResults;
  }[] = [];
  reads.forEach((read, index) => {
    const entry = accounts[index];
    if (read.status === 'rejected') failedKeys.push(entry.key);
    else
      for (const result of read.value)
        if (result.insights.impressions >= MIN_RANKED_IMPRESSIONS)
          candidates.push({ entry, result });
  });

  const entries = new Map(
    candidates.map(({ entry, result }) => [result, entry]),
  );
  const ranked = rankAdResults([...entries.keys()], 'ctr');
  const strongest = ranked.slice(
    0,
    Math.min(HIGHLIGHTED_ADS, Math.ceil(ranked.length / 2)),
  );
  const weakest = ranked
    .slice(Math.max(strongest.length, ranked.length - HIGHLIGHTED_ADS))
    .toReversed();

  const shown = [...strongest, ...weakest];
  const ads = new Map<UnifiedEntityResults, UnifiedAd>();
  // Names and pictures are a bonus: without them the results still stand.
  await Promise.allSettled(
    accounts.map(async (entry) => {
      const own = shown.filter((result) => entries.get(result) === entry);
      if (own.length === 0) return;
      const found = await gateway.listAdsByIds(
        entry.scope,
        own.map(({ entityId }) => entityId),
        signal,
      );
      for (const result of own) {
        const ad = found.find(({ id }) => id === result.entityId);
        if (ad) ads.set(result, ad);
      }
    }),
  );
  signal?.throwIfAborted();

  const toAds = (results: UnifiedEntityResults[]): AdsOverviewAd[] =>
    results.flatMap((result) => {
      const entry = entries.get(result);
      return entry
        ? [{ entry, row: toCreativeRow(result, ads.get(result)) }]
        : [];
    });
  return {
    failedKeys,
    strongest: toAds(strongest),
    weakest: toAds(weakest),
  };
}
