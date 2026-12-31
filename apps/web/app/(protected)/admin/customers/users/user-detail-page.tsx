'use client';

import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import { ButtonVariant, PlatformRole } from '@genfeedai/contracts';
import type { IUser } from '@genfeedai/contracts/interfaces';
import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { logger } from '@services/core/logger.service';
import { UsersService } from '@services/organization/users.service';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import LazyLoadingFallback from '@ui/loading/fallback/LazyLoadingFallback';
import { Avatar } from '@ui/primitives/avatar';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Users, VenetianMask } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { readRouteParam } from '@/lib/route-params';
import { useImpersonateUser } from './use-impersonate-user';
import UserDetails from './user-details';
import { EMPTY_VALUE, getUserDisplayName } from './user-display.helpers';
import UserStandingActions from './user-standing-actions';

export default function UserDetailPage() {
  const queryClient = useQueryClient();
  const translate = useTranslations('pages.adminUsers');
  const translateTitle = useTranslations('pages.adminTitles');
  const params = useRouteParams<{ id: string }>();
  const userId = readRouteParam(params.id);
  const impersonateUser = useImpersonateUser();
  const getUsersService = useAuthedService((token: string) =>
    UsersService.getInstance(token),
  );

  const {
    data: user,
    isPending,
    isFetching,
    error: userError,
    refetch,
  } = useQuery<IUser>({
    // The prerendered shell has no id yet.
    enabled: Boolean(userId),
    queryFn: async ({ signal }) => {
      const service = await getUsersService();
      return service.findOne(userId, {}, signal);
    },
    queryKey: ['admin-user', userId],
  });

  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (userError) {
      logger.error('GET /users/:id failed', userError);
    }
  }, [userError]);

  const displayName = user ? getUserDisplayName(user) : undefined;
  useRegisterBreadcrumbLeaf(userId, displayName);

  return (
    <AdminPageShell
      title={translateTitle('user')}
      icon={Users}
      onRefresh={() => {
        void refetch();
      }}
      isRefreshing={isFetching && !isPending}
      primaryAction={
        user && user.platformRole !== PlatformRole.SUPERADMIN ? (
          <Button
            icon={<VenetianMask />}
            label={translate('impersonate')}
            onClick={() => {
              void impersonateUser(user);
            }}
            variant={ButtonVariant.SECONDARY}
          />
        ) : undefined
      }
    >
      {user ? (
        <div className="space-y-4">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar
              alt={displayName || user.email}
              name={displayName || user.email}
              size="lg"
              src={user.avatar}
            />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-lg font-semibold">
                {displayName || user.email || EMPTY_VALUE}
              </h2>
              <p className="truncate text-sm text-muted-foreground">
                {displayName
                  ? user.email || EMPTY_VALUE
                  : user.handle || EMPTY_VALUE}
              </p>
            </div>
          </div>
          {user.platformRole !== PlatformRole.SUPERADMIN ? (
            <UserStandingActions
              user={user}
              onUpdated={(updated) => {
                queryClient.setQueryData(['admin-user', userId], updated);
                void queryClient.invalidateQueries({
                  queryKey: ['admin-users'],
                });
              }}
            />
          ) : null}
          <UserDetails
            key={user.id}
            className="lg:grid-cols-2"
            user={user}
            onUpdated={(updated) => {
              queryClient.setQueryData(['admin-user', userId], updated);
              void queryClient.invalidateQueries({ queryKey: ['admin-users'] });
            }}
          />
        </div>
      ) : isPending ? (
        <LazyLoadingFallback className="min-h-0" />
      ) : (
        <EmptyState icon={Users} title={translate('notFound')} />
      )}
    </AdminPageShell>
  );
}
