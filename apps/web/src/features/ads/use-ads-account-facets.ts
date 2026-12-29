import { toConnectedAccount } from '@genfeedai/helpers/publisher/connected-account.helper';
import type { FilterMenuFacet } from '@props/ui/forms/filter-menu.props';
import { accountFilterOption } from '@ui/display/connected-account/account-filter-option';
import { useTranslations } from 'next-intl';
import {
  ADS_DATE_RANGES,
  DEFAULT_ADS_DATE_RANGE,
} from '@/features/ads/ads-manager.helpers';
import type {
  AdsAccountSelection,
  AdsManagerLocation,
} from '@/features/ads/props/ads-manager.props';

/** The filters every page about one ad account has: login, account and dates.
 * A page that reads fixed dates passes none. */
export function useAdsAccountFacets(
  { account, accounts, login, logins }: AdsAccountSelection,
  datePreset: string | undefined,
  choose: (key: keyof AdsManagerLocation, value?: string) => void,
): FilterMenuFacet[] {
  const translate = useTranslations('pages.adsManager');
  const facets: FilterMenuFacet[] = [];
  if (login && logins.length > 1)
    facets.push({
      isCounted: false,
      key: 'credential',
      label: translate('filters.login'),
      onChange: (value) => choose('credential', value),
      options: logins.map((item) =>
        accountFilterOption(toConnectedAccount(item), item.id),
      ),
      selection: 'single',
      value: login.id,
    });
  if (account)
    facets.push({
      isCounted: false,
      key: 'account',
      label: translate('filters.account'),
      onChange: (value) => choose('account', value),
      options: (accounts.data ?? []).map((item) => ({
        isLiteral: true,
        label: item.name || item.id,
        value: item.id,
      })),
      selection: 'single',
      value: account.id,
    });
  if (datePreset)
    facets.push({
      defaultValue: DEFAULT_ADS_DATE_RANGE,
      key: 'range',
      label: translate('filters.range'),
      onChange: (value) =>
        choose('range', value === DEFAULT_ADS_DATE_RANGE ? undefined : value),
      options: ADS_DATE_RANGES.map((range) => ({
        label: translate(`ranges.${range}`),
        value: range,
      })),
      selection: 'single',
      value: datePreset,
    });
  return facets;
}
