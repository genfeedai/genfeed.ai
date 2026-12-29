'use client';

import { hasOrganizationBillingHint } from '@genfeedai/config/license';
import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { MemberRole } from '@genfeedai/contracts';
import { useBillingAccount } from '@genfeedai/hooks/data/use-billing-account/use-billing-account';
import { useMemo } from 'react';

/** `pending` until the role or the billing account has loaded. */
type SettingsPageAccess = 'allowed' | 'pending' | 'refused';

export interface SettingsPageAccessState {
  /** Owners and admins, who are refused only for lack of a billing role. */
  isManager: boolean;
  /** By page id. A page that is not listed is open to every member. */
  pages: Readonly<Record<string, SettingsPageAccess | undefined>>;
}

/**
 * The organization pages the API refuses some members, by its own rules: Memory
 * is for owners and admins, Affiliates for whoever is on the billing account.
 * A failed lookup refuses nobody: the API decides when the page reads.
 *
 * @param isActive false holds the billing lookup while nothing on screen needs it.
 */
export function useSettingsPageAccess(
  isActive = true,
): SettingsPageAccessState {
  const { accessState, isLoading, isSuperAdmin } = useAccessState();
  const billing = useBillingAccount({
    enabled: isActive && hasOrganizationBillingHint(),
  });
  const role = accessState?.memberRole;
  const isManager = role === MemberRole.OWNER || role === MemberRole.ADMIN;

  let memory: SettingsPageAccess = 'allowed';
  if (!role && isLoading) {
    memory = 'pending';
  } else if (role && !isManager && !isSuperAdmin) {
    memory = 'refused';
  }

  let referrals: SettingsPageAccess = 'allowed';
  if (billing.account) {
    referrals = billing.account.callerRole ? 'allowed' : 'refused';
  } else if (billing.isLoading) {
    referrals = 'pending';
  }

  return useMemo(
    () => ({
      isManager,
      pages: {
        'organization/memory': memory,
        'organization/referrals': referrals,
      },
    }),
    [isManager, memory, referrals],
  );
}
