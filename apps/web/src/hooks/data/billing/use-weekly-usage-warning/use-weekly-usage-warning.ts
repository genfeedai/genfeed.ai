'use client';

import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { useEffect } from 'react';
import {
  type AccountUsageInput,
  getAccountUsage,
} from '@/components/topbars/credits-bar/account-usage';
import { coerceFiniteBalance } from '@/components/topbars/credits-bar/coerce-finite-balance';
import { useUsageNotice } from '@/hooks/data/billing/use-usage-notice/use-usage-notice';
import type { useSubscription } from '@/hooks/data/subscription/use-subscription/use-subscription';

const STORAGE_KEY_PREFIX = 'genfeed:weekly-usage-warning:v1:';

/** True the first time it is asked about this week, in this browser. */
function claimWarning(organizationId: string, week: string): boolean {
  const key = `${STORAGE_KEY_PREFIX}${organizationId}`;

  try {
    if (window.localStorage.getItem(key) === week) {
      return false;
    }
    window.localStorage.setItem(key, week);
    return true;
  } catch {
    // Without storage it would repeat on every page, so the topbar notice,
    // which shows the same warning, has to do.
    return false;
  }
}

/** Says once a week that the weekly limit is nearly used up. */
export function useWeeklyUsageWarning(
  creditsBreakdown: ReturnType<typeof useSubscription>['creditsBreakdown'],
): void {
  const { organizationId } = useBrand();
  const input: AccountUsageInput = {
    balance: coerceFiniteBalance(creditsBreakdown?.total),
    creditsBreakdown,
    lowCreditThreshold: null,
  };
  const usage = getAccountUsage(input);
  const message = useUsageNotice(usage)?.message;
  const week =
    usage.period === 'week' && usage.status === 'low' ? usage.resetAt : null;

  // use-effect-audit: ignore shows a toast and records it in browser storage
  useEffect(() => {
    if (
      organizationId &&
      week &&
      message &&
      claimWarning(organizationId, week)
    ) {
      NotificationsService.getInstance().warning(message);
    }
  }, [message, organizationId, week]);
}
