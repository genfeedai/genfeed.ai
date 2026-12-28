import { SocialWarmupSignalStatus } from '@genfeedai/contracts';
import type { AccountHealthSummary } from '@genfeedai/contracts/interfaces';
import { Badge } from '@ui/primitives/badge';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import { STATE_MESSAGE_KEYS } from './account-connection-status.util';
import { getHealthBadgeVariant } from './account-health-badge-variant';

/** What the evidence says about the account's age; the rest is verified. */
const UNVERIFIED_AGE_MESSAGE_KEYS: Partial<
  Record<
    SocialWarmupSignalStatus,
    | 'health.accountAgeFailed'
    | 'health.accountAgeMissing'
    | 'health.accountAgeStale'
  >
> = {
  [SocialWarmupSignalStatus.FAILED]: 'health.accountAgeFailed',
  [SocialWarmupSignalStatus.MISSING]: 'health.accountAgeMissing',
  [SocialWarmupSignalStatus.STALE]: 'health.accountAgeStale',
};

/** An account's health on a platform that has no warm-up program. */
export default function AccountHealthOverview({
  health,
}: {
  health: AccountHealthSummary;
}) {
  const translate = useTranslations('pages.brandSocialMedia');
  const { accountAgeStatus, connectedDays, publishedPosts } = health.signals;
  const ageKey =
    (accountAgeStatus && UNVERIFIED_AGE_MESSAGE_KEYS[accountAgeStatus]) ??
    'health.accountAgeVerified';

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={getHealthBadgeVariant(health)}>
          {translate(STATE_MESSAGE_KEYS[health.state])}
        </Badge>
        <Text color="muted" size="sm">
          {translate('score', { score: health.score })}
        </Text>
      </div>
      <Text as="p" color="muted" size="sm">
        {translate(ageKey, { connectedDays, publishedPosts })}
      </Text>
    </div>
  );
}
