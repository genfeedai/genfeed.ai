'use client';

import { MemberRole } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { TabsProps } from '@genfeedai/contracts/interfaces';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useTranslations } from 'next-intl';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';

/**
 * The two tabs of Apps. Only owners and admins have a second one, so members
 * see no tab bar. `isRolePending` is true until the member's role is known.
 */
export function useAppsTabs(): {
  canManage: boolean;
  isRolePending: boolean;
  tabs: TabsProps | undefined;
} {
  const translate = useTranslations('common.apps');
  const { orgHref } = useOrgUrl();
  const role = useUserRole();
  const canManage = role === MemberRole.OWNER || role === MemberRole.ADMIN;

  return {
    canManage,
    isRolePending: role === undefined,
    tabs: canManage
      ? {
          ariaLabel: translate('tabs.label'),
          tabs: [
            {
              href: orgHref(APP_ROUTES.APPS.ROOT),
              id: 'mine',
              label: translate('tabs.mine'),
              matchMode: 'exact',
            },
            {
              href: orgHref(APP_ROUTES.APPS.ORGANIZATION),
              id: 'organization',
              label: translate('tabs.organization'),
            },
          ],
        }
      : undefined,
  };
}
