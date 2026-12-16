import type {
  ICredential,
  UnifiedAdAccount,
  UnifiedEntityResults,
} from '@genfeedai/contracts/interfaces';
import { formatSnakeCaseLabel } from '@genfeedai/helpers/formatting/format/format.helper';
import type {
  AdsEntityLevel,
  AdsEntityRow,
  AdsManagerLocation,
  AdsResultTotals,
} from '@/features/ads/props/ads-manager.props';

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

export const DEFAULT_ADS_DATE_RANGE = 'last_30d';

export const ADS_STATUS_FILTERS = ['all', 'active', 'paused'] as const;

/** Facebook logins that can hold ad accounts. */
const META_LOGIN_PLATFORMS = new Set(['facebook', 'meta']);

/** Meta reports an account in good standing as 1. */
const META_ACTIVE_ACCOUNT_STATUS = '1';

const META_MANAGER_SECTIONS = {
  ad: { path: 'ads', selection: 'selected_ad_ids' },
  adset: { path: 'adsets', selection: 'selected_adset_ids' },
  campaign: { path: 'campaigns', selection: 'selected_campaign_ids' },
} as const satisfies Record<AdsEntityLevel, object>;

/**
 * Everything below a choice belongs to it: another ad account has other
 * campaigns, and a search or open sidebar belongs to the list it was made on.
 */
const LIST_PARAMS = ['q', 'selected', 'status'];
const PARAMS_BELOW: Partial<Record<keyof AdsManagerLocation, string[]>> = {
  account: ['campaign', 'adset', ...LIST_PARAMS],
  adset: LIST_PARAMS,
  campaign: ['adset', ...LIST_PARAMS],
  credential: ['account', 'campaign', 'adset', ...LIST_PARAMS],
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

export function getAdsLevel({
  adset,
  campaign,
}: AdsManagerLocation): AdsEntityLevel {
  if (!campaign) return 'campaign';
  return adset ? 'ad' : 'adset';
}

export function getMetaLogins(credentials: ICredential[]): ICredential[] {
  return credentials.filter(
    (credential) =>
      credential.isConnected &&
      !credential.isDeleted &&
      META_LOGIN_PLATFORMS.has(String(credential.platform).toLowerCase()),
  );
}

/** The chosen login, else the first that may read ads. */
export function pickMetaLogin(
  logins: ICredential[],
  chosenId?: string,
): ICredential | undefined {
  return (
    logins.find((login) => login.id === chosenId) ??
    logins.find((login) => login.adsCapability !== 'reconnect') ??
    logins[0]
  );
}

/** The chosen ad account, else the first in good standing. */
export function pickAdAccount(
  accounts: UnifiedAdAccount[],
  chosenId?: string,
): UnifiedAdAccount | undefined {
  return (
    accounts.find((account) => account.id === chosenId) ??
    accounts.find((account) => account.status === META_ACTIVE_ACCOUNT_STATUS) ??
    accounts[0]
  );
}

export function isActiveStatus(status: string): boolean {
  return status.toUpperCase() === 'ACTIVE';
}

/** Paused itself, or stopped because its campaign or ad set is paused. */
export function isPausedStatus(status: string): boolean {
  return status.toUpperCase().endsWith('PAUSED');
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

function sumKnown(values: (number | undefined)[]): number | undefined {
  const known = values.filter((value) => value !== undefined);
  return known.length > 0
    ? known.reduce((total, value) => total + value, 0)
    : undefined;
}

/** Rates come from the summed counts: averaging per-row rates would be wrong. */
export function sumResults(rows: AdsEntityRow[]): AdsResultTotals {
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

export function getMetaManagerUrl(
  level: AdsEntityLevel,
  accountId: string,
  entityId: string,
): string {
  const { path, selection } = META_MANAGER_SECTIONS[level];
  const params = new URLSearchParams({
    act: accountId.replace(ACCOUNT_PREFIX, ''),
    [selection]: entityId,
  });
  return `https://adsmanager.facebook.com/adsmanager/manage/${path}?${params}`;
}

/**
 * Meta's own constants, such as CAMPAIGN_PAUSED, as words. Current objectives
 * carry an OUTCOME_ prefix that tells nobody anything.
 */
export function formatMetaConstant(value: string): string {
  return formatSnakeCaseLabel(value.replace(OUTCOME_PREFIX, '').toLowerCase());
}
