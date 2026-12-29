import {
  AdsPlatform,
  type AdsReviewedValues,
  type ICredential,
  type UnifiedAd,
  type UnifiedAdAccount,
  type UnifiedEntityResults,
  type UpdateAdSetInput,
} from '@genfeedai/contracts/interfaces';
import { formatSnakeCaseLabel } from '@genfeedai/helpers/formatting/format/format.helper';
import {
  fromDateTimeLocalInput,
  toDateTimeLocalInput,
} from '@helpers/formatting/timezone/timezone.helper';
import type {
  AdsCreativeSort,
  AdsDraftReview,
  AdsEditableBudget,
  AdsEntityDraft,
  AdsEntityLevel,
  AdsEntityRow,
  AdsManagerLocation,
  AdsResultTotals,
} from '@/features/ads/props/ads-manager.props';
import { isPastScheduleInstant } from '@/features/posts/shared/release-status.helpers';

/** Date ranges Meta can report on directly. */
export const ADS_DATE_RANGES = [
  'today',
  'yesterday',
  'last_7d',
  'last_14d',
  'last_30d',
  'last_90d',
] as const;

// Intl throws on anything that isn't a three-letter code.
const CURRENCY_CODE = /^[a-z]{3}$/i;
const OUTCOME_PREFIX = /^OUTCOME_/;
const ACCOUNT_PREFIX = /^act_/;
const ACTIVE_STATUSES = new Set(['ACTIVE', 'ENABLE', 'ENABLED']);
const SELF_PAUSED_STATUSES = new Set(['DISABLE', 'DISABLED', 'PAUSED']);
const FINAL_STATUSES = new Set([
  'ARCHIVED',
  'CANCELED',
  'CANCELLED',
  'COMPLETED',
  'DELETE',
  'DELETED',
  'REMOVED',
]);

export const DEFAULT_ADS_DATE_RANGE = 'last_30d';

/** The results ads can be ranked by, the default first. */
export const ADS_CREATIVE_SORTS = [
  'spend',
  'roas',
  'conversions',
  'ctr',
  'clicks',
] as const satisfies AdsCreativeSort[];

/** With fewer views a click rate is chance, so it doesn't rank an ad. */
export const MIN_RANKED_IMPRESSIONS = 1000;

export const ADS_STATUS_FILTERS = ['all', 'active', 'paused'] as const;

/** Credential platforms that back an ad platform in the Ads manager. */
const CREDENTIAL_TO_ADS_PLATFORM: Record<string, AdsPlatform> = {
  facebook: AdsPlatform.META,
  google_ads: AdsPlatform.GOOGLE,
  linkedin_ads: AdsPlatform.LINKEDIN,
  meta: AdsPlatform.META,
  tiktok_ads: AdsPlatform.TIKTOK,
  x_ads: AdsPlatform.X,
};

/** Statuses that mark an ad account as active across supported ad platforms. */
const ACTIVE_ACCOUNT_STATUSES = new Set([
  '1',
  'ACTIVE',
  'ENABLE',
  'ENABLED',
  'STATUS_ENABLE',
]);

const META_MANAGER_SECTIONS = {
  ad: { path: 'ads', selection: 'selected_ad_ids' },
  adset: { path: 'adsets', selection: 'selected_adset_ids' },
  campaign: { path: 'campaigns', selection: 'selected_campaign_ids' },
} as const satisfies Record<AdsEntityLevel, object>;

/**
 * Everything below a choice belongs to it: another ad account has other
 * campaigns, and a search or open sidebar belongs to the list it was made on.
 */
const LIST_PARAMS = ['page', 'q', 'selected', 'status'];
const PARAMS_BELOW: Partial<Record<keyof AdsManagerLocation, string[]>> = {
  account: ['campaign', 'adset', ...LIST_PARAMS],
  adset: LIST_PARAMS,
  campaign: ['adset', ...LIST_PARAMS],
  credential: ['account', 'campaign', 'adset', ...LIST_PARAMS],
  range: ['page'],
  sort: ['page'],
};

export function buildAdsManagerQuery(
  current: string,
  key: keyof AdsManagerLocation,
  value: string | undefined,
): string {
  const params = new URLSearchParams(current);
  for (const below of PARAMS_BELOW[key] ?? []) params.delete(below);
  if (value) params.set(key, value);
  else params.delete(key);
  return params.toString();
}

export function getAdsDatePreset(chosen?: string): string {
  return (
    ADS_DATE_RANGES.find((range) => range === chosen) ?? DEFAULT_ADS_DATE_RANGE
  );
}

export function getAdsLevel({
  adset,
  campaign,
}: AdsManagerLocation): AdsEntityLevel {
  if (!campaign) return 'campaign';
  return adset ? 'ad' : 'adset';
}

export function getCredentialAdsPlatform(
  credential: Pick<ICredential, 'platform'>,
): AdsPlatform | undefined {
  return CREDENTIAL_TO_ADS_PLATFORM[String(credential.platform).toLowerCase()];
}

/** Every ad login of the brand, also the ones that must be connected again. */
export function getAdsConnections(credentials: ICredential[]): ICredential[] {
  return credentials.filter(
    (credential) =>
      !credential.isDeleted &&
      getCredentialAdsPlatform(credential) !== undefined,
  );
}

/** The chosen login, else the first that may read ads. */
export function pickAdsLogin(
  logins: ICredential[],
  chosenId?: string,
): ICredential | undefined {
  return (
    logins.find((login) => login.id === chosenId) ??
    logins.find((login) => login.adsCapability !== 'reconnect') ??
    logins[0]
  );
}

/** Meta requires explicit ads_management; dedicated ads logins grant it on connect. */
export function canEditAdsLogin(
  login: ICredential,
  platform: AdsPlatform,
): boolean {
  return platform === AdsPlatform.META
    ? login.adsEditCapability === 'ok'
    : true;
}

/** Meta edits all three levels; Google, TikTok, X and LinkedIn edit campaigns only. */
export function canEditLevel(
  platform: AdsPlatform,
  level: AdsEntityLevel,
): boolean {
  return platform === AdsPlatform.META || level === 'campaign';
}

export function isActiveAdAccount(status: string): boolean {
  return ACTIVE_ACCOUNT_STATUSES.has(status.toUpperCase());
}

/** The chosen ad account, else the first in good standing. */
export function pickAdAccount(
  accounts: UnifiedAdAccount[],
  chosenId?: string,
): UnifiedAdAccount | undefined {
  return (
    accounts.find((account) => account.id === chosenId) ??
    accounts.find((account) => isActiveAdAccount(account.status)) ??
    accounts[0]
  );
}

/**
 * The ad account to create in: the chosen one, else the only usable one. With
 * several, a person decides, because an ad spends that account's money.
 */
export function pickAdAccountToCreateIn(
  accounts: UnifiedAdAccount[],
  chosenId?: string,
): UnifiedAdAccount | undefined {
  if (chosenId) return accounts.find((account) => account.id === chosenId);
  const active = accounts.filter(({ status }) => isActiveAdAccount(status));
  const usable = active.length > 0 ? active : accounts;
  return usable.length === 1 ? usable[0] : undefined;
}

export function isActiveStatus(status: string): boolean {
  return ACTIVE_STATUSES.has(status.toUpperCase());
}

/** Paused itself, or stopped because its campaign or ad set is paused. */
function isPausedStatus(status: string): boolean {
  const normalized = status.toUpperCase();
  return SELF_PAUSED_STATUSES.has(normalized) || normalized.endsWith('PAUSED');
}

/** Platforms refuse changes to finished items, and non-Meta edits campaigns only. */
export function canEditEntity(
  { status }: AdsEntityRow,
  platform: AdsPlatform = AdsPlatform.META,
  level: AdsEntityLevel = 'campaign',
): boolean {
  return (
    canEditLevel(platform, level) && !FINAL_STATUSES.has(status.toUpperCase())
  );
}

/**
 * Anything not paused itself or still a draft: a Meta ad stopped only by its
 * paused campaign would run again with that campaign, so it can still be paused.
 */
export function canPauseEntity(
  row: AdsEntityRow,
  platform: AdsPlatform = AdsPlatform.META,
  level: AdsEntityLevel = 'campaign',
): boolean {
  const normalized = row.status.toUpperCase();
  return (
    canEditEntity(row, platform, level) &&
    !SELF_PAUSED_STATUSES.has(normalized) &&
    normalized !== 'DRAFT'
  );
}

export function getEditableBudget({
  dailyBudget,
  lifetimeBudget,
}: AdsEntityRow): AdsEditableBudget | undefined {
  if (dailyBudget) return { amount: dailyBudget, field: 'dailyBudget' };
  if (lifetimeBudget)
    return { amount: lifetimeBudget, field: 'lifetimeBudget' };
  return undefined;
}

/** End dates are editable on Meta ad sets in the ad account's time zone. */
export function canEditEndDate(
  level: AdsEntityLevel,
  timezone: string,
  platform: AdsPlatform = AdsPlatform.META,
): boolean {
  return (
    platform === AdsPlatform.META &&
    level === 'adset' &&
    toDateTimeLocalInput(new Date(), timezone) !== ''
  );
}

export function toEntityDraft(
  row: AdsEntityRow,
  timezone: string,
): AdsEntityDraft {
  return {
    budget: String(getEditableBudget(row)?.amount ?? ''),
    endTime: row.endDate ? toDateTimeLocalInput(row.endDate, timezone) : '',
    name: row.name,
  };
}

/** Only what differs from the item as it was opened, and what is wrong. */
export function reviewEntityDraft(
  row: AdsEntityRow,
  draft: AdsEntityDraft,
  timezone: string,
): AdsDraftReview {
  const initial = toEntityDraft(row, timezone);
  const changes: UpdateAdSetInput = {};
  const errors: AdsDraftReview['errors'] = {};

  const name = draft.name.trim();
  if (!name) errors.name = 'name';
  else if (name !== initial.name.trim()) changes.name = name;

  const budget = getEditableBudget(row);
  if (budget) {
    const amount = Number(draft.budget);
    if (!Number.isFinite(amount) || amount <= 0) errors.budget = 'budget';
    else if (amount !== budget.amount) changes[budget.field] = amount;
  }

  if (draft.endTime !== initial.endTime) {
    const endTime = fromDateTimeLocalInput(draft.endTime, timezone);
    if (!endTime) errors.endTime = 'endMissing';
    else if (isPastScheduleInstant(endTime)) errors.endTime = 'endPast';
    else changes.endTime = endTime;
  }
  return { changes, errors };
}

/** What the form showed for each changed field, so a stale save is refused. */
export function getReviewedValues(
  row: AdsEntityRow,
  changes: UpdateAdSetInput,
): AdsReviewedValues {
  return {
    ...(changes.name !== undefined && { name: row.name }),
    ...(changes.dailyBudget !== undefined && {
      dailyBudget: row.dailyBudget ?? null,
    }),
    ...(changes.lifetimeBudget !== undefined && {
      lifetimeBudget: row.lifetimeBudget ?? null,
    }),
    ...(changes.endTime !== undefined && { endTime: row.endDate ?? null }),
  };
}

/** Keeps what was typed and moves every untouched field to the newer item. */
export function rebaseEntityDraft(
  draft: AdsEntityDraft,
  row: AdsEntityRow,
  newerRow: AdsEntityRow,
  timezone: string,
): AdsEntityDraft {
  const initial = toEntityDraft(row, timezone);
  const newer = toEntityDraft(newerRow, timezone);
  const keep = (field: keyof AdsEntityDraft) =>
    draft[field] === initial[field] ? newer[field] : draft[field];
  return {
    budget: keep('budget'),
    endTime: keep('endTime'),
    name: keep('name'),
  };
}

/** Rows with their results, running ones first, in the order Meta listed them. */
export function toEntityRows(
  entities: AdsEntityRow[],
  results: UnifiedEntityResults[],
): AdsEntityRow[] {
  const insights = new Map(
    results.map((result) => [result.entityId, result.insights]),
  );
  const rows = entities.map((entity) => ({
    ...entity,
    insights: insights.get(entity.id),
  }));
  return [
    ...rows.filter((row) => isActiveStatus(row.status)),
    ...rows.filter((row) => !isActiveStatus(row.status)),
  ];
}

export function filterEntityRows(
  rows: AdsEntityRow[],
  { search, status }: { search: string; status: string },
): AdsEntityRow[] {
  const term = search.trim().toLowerCase();
  return rows.filter(
    (row) =>
      (!term || row.name.toLowerCase().includes(term)) &&
      (status !== 'active' || isActiveStatus(row.status)) &&
      (status !== 'paused' || isPausedStatus(row.status)),
  );
}

/** Best first. Ads the platform gave no usable number for come last. */
export function rankAdResults(
  results: UnifiedEntityResults[],
  sort: AdsCreativeSort,
): UnifiedEntityResults[] {
  const read = ({ insights }: UnifiedEntityResults) =>
    (sort === 'ctr' && insights.impressions < MIN_RANKED_IMPRESSIONS
      ? undefined
      : insights[sort]) ?? -1;
  return results.toSorted(
    (a, b) => read(b) - read(a) || b.insights.spend - a.insights.spend,
  );
}

/** A result with its ad. The platform may no longer return the ad itself. */
export function toCreativeRow(
  { entityId, insights }: UnifiedEntityResults,
  ad: UnifiedAd | undefined,
): AdsEntityRow {
  return {
    creative: ad?.creative,
    id: entityId,
    insights,
    name: ad?.name || entityId,
    status: ad?.status ?? 'UNKNOWN',
  };
}

function sumKnown(values: (number | undefined)[]): number | undefined {
  const known = values.filter((value) => value !== undefined);
  return known.length > 0
    ? known.reduce((total, value) => total + value, 0)
    : undefined;
}

/** Rates come from the summed counts: averaging per-row rates would be wrong. */
export function sumResults(
  rows: Pick<AdsEntityRow, 'insights'>[],
): AdsResultTotals {
  const insights = rows.flatMap((row) => row.insights ?? []);
  const spend = sumKnown(insights.map((item) => item.spend)) ?? 0;
  const impressions = sumKnown(insights.map((item) => item.impressions)) ?? 0;
  const clicks = sumKnown(insights.map((item) => item.clicks)) ?? 0;
  const revenue = sumKnown(insights.map((item) => item.revenue));
  return {
    clicks,
    conversions: sumKnown(insights.map((item) => item.conversions)),
    ctr: impressions > 0 ? (clicks / impressions) * 100 : undefined,
    impressions,
    roas: revenue !== undefined && spend > 0 ? revenue / spend : undefined,
    spend,
  };
}

/** An amount in the ad account's own currency, never converted. */
export function formatAdMoney(
  amount: number,
  currency: string,
  locale: string,
): string {
  return CURRENCY_CODE.test(currency)
    ? new Intl.NumberFormat(locale, { currency, style: 'currency' }).format(
        amount,
      )
    : new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
        amount,
      );
}

export function formatAdRate(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: 2,
    style: 'percent',
  }).format(value / 100);
}

export function formatAdRoas(value: number, locale: string): string {
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value)}x`;
}

export function getAdsManagerUrl(
  platform: AdsPlatform,
  level: AdsEntityLevel,
  accountId: string,
  entityId: string,
): string {
  switch (platform) {
    case AdsPlatform.META: {
      const { path, selection } = META_MANAGER_SECTIONS[level];
      const params = new URLSearchParams({
        act: accountId.replace(ACCOUNT_PREFIX, ''),
        [selection]: entityId,
      });
      return `https://adsmanager.facebook.com/adsmanager/manage/${path}?${params}`;
    }
    case AdsPlatform.GOOGLE:
      return 'https://ads.google.com/';
    case AdsPlatform.TIKTOK:
      return `https://ads.tiktok.com/i18n/manage/campaign?aadvid=${encodeURIComponent(accountId)}`;
    case AdsPlatform.X:
      return `https://ads.x.com/campaigns/${encodeURIComponent(accountId)}`;
    case AdsPlatform.LINKEDIN:
      return `https://www.linkedin.com/campaignmanager/accounts/${encodeURIComponent(accountId)}/campaigns`;
  }
}

/**
 * Meta's own constants, such as CAMPAIGN_PAUSED, as words. Current objectives
 * carry an OUTCOME_ prefix that tells nobody anything.
 */
export function formatMetaConstant(value: string): string {
  return formatSnakeCaseLabel(value.replace(OUTCOME_PREFIX, '').toLowerCase());
}
