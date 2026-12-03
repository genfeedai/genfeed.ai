'use client';

import { ButtonVariant, PlatformRole } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { Button } from '@ui/primitives/button';
import { VenetianMask } from 'lucide-react';
import dynamic from 'next/dynamic';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import type { AdminUserDetailPanelProps } from '@/features/admin/props/admin-user.props';
import UserDetails from './user-details';
import UserStandingActions from './user-standing-actions';

const UserSidebarActivity = dynamic(() => import('./user-sidebar-activity'), {
  ssr: false,
});

/** Quick look at a user from the list; the full page lives at `.../users/:id`. */
export default function UserDetailPanel({
  user,
  onImpersonate,
  onUpdated,
}: AdminUserDetailPanelProps) {
  const translate = useTranslations('pages.adminUsers');

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <NextLink href={`${APP_ROUTES.ADMIN.CUSTOMERS.USERS}/${user.id}`}>
            {translate('openProfile')}
          </NextLink>
        </Button>
        {user.platformRole !== PlatformRole.SUPERADMIN ? (
          <Button
            icon={<VenetianMask />}
            label={translate('impersonate')}
            onClick={() => onImpersonate(user)}
            variant={ButtonVariant.SECONDARY}
          />
        ) : null}
      </div>

      {user.platformRole !== PlatformRole.SUPERADMIN ? (
        <UserStandingActions user={user} onUpdated={onUpdated} />
      ) : null}

      <UserDetails key={user.id} user={user} onUpdated={onUpdated} />

      <UserSidebarActivity userId={user.id} />
    </div>
  );
}
