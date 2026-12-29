'use client';

import { getUsageCostNotice } from '@genfeedai/contracts/constants';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { useTopbarBalances } from '@/hooks/data/billing/use-topbar-balances/use-topbar-balances';

/**
 * Words a cost for a confirmation or a toast: one sentence when the job takes a
 * large share of what is left, or more than is left, and nothing for an ordinary
 * job. `UsageCostNote` says the same beside a button.
 */
export function useUsageCostText(): (
  credits: number | null | undefined,
) => string | null {
  const translate = useTranslations('ui.usageCostNote');
  const { genfeedBalance } = useTopbarBalances();

  return useCallback(
    (credits) => {
      const notice = getUsageCostNotice(credits, genfeedBalance);
      if (!notice) {
        return null;
      }
      return notice.kind === 'large'
        ? `${translate('large', { percent: notice.percent })}.`
        : `${translate('notEnough')}.`;
    },
    [genfeedBalance, translate],
  );
}
