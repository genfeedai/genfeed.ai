'use client';

import { PlatformRole } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  EMPTY_PAGE_TOTALS,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import type {
  IPaginatedResponse,
  IUser,
} from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import type { TableAction, TableColumn } from '@props/ui/display/table.props';
import { logger } from '@services/core/logger.service';
import { UsersService } from '@services/organization/users.service';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import SearchField from '@ui/content/search-field/SearchField';
import AppTable from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Avatar } from '@ui/primitives/avatar';
import { Users, VenetianMask } from 'lucide-react';
import NextLink from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { useAdminSearchParam } from '@/components/content/admin-filters/useAdminSearchParam';
import { useTableSort } from '@/hooks/ui/use-table-sort/use-table-sort';
import { useImpersonateUser } from './use-impersonate-user';
import UserDetailPanel from './user-detail-panel';
import { EMPTY_VALUE, getUserDisplayName } from './user-display.helpers';
import UserEmail from './user-email';
import UserStandingBadge from './user-standing-badge';

const USER_SORT_KEYS = ['name', 'email', 'createdAt', 'lastActiveAt'];
const ALL_STANDINGS = 'all';
const STANDING_FILTERS = [
  'active',
  'churned',
  'banned',
  'deletionRequested',
] as const;
type StandingFilter = (typeof STANDING_FILTERS)[number];

function readStandingFilter(value: string | null): StandingFilter | undefined {
  return STANDING_FILTERS.find((standing) => standing === value);
}

export default function UsersList() {
  const queryClient = useQueryClient();
  const translate = useTranslations('pages.adminUsers');
  const translateStanding = useTranslations('pages.adminUsers.standing');
  const translateTotal = useTranslations('ui.listTotals');
  const impersonateUser = useImpersonateUser();
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const { replace } = useRouter();
  const currentPage = Number(searchParams.get('page')) || 1;
  const standing = readStandingFilter(searchParams.get('standing'));

  const setStanding = (value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    const next = readStandingFilter(value);
    if (next) params.set('standing', next);
    else params.delete('standing');
    params.delete('page');
    const queryString = params.toString();
    replace(queryString ? `${pathname}?${queryString}` : pathname, {
      scroll: false,
    });
  };
  const { search, setSearch } = useAdminSearchParam();
  const { sort, sortKey, sortDirection, onSortChange } = useTableSort({
    allowedKeys: USER_SORT_KEYS,
  });
  // The standing joins the key only when it filters, so the unfiltered key
  // keeps the shape other admin code reads.
  const listQueryKey = [
    'admin-users',
    currentPage,
    search,
    sort,
    ...(standing ? [standing] : []),
  ];
  const getUsersService = useAuthedService((token: string) =>
    UsersService.getInstance(token),
  );

  const {
    data: usersPage,
    isLoading,
    isFetching,
    error: usersError,
    refetch,
  } = useQuery<IPaginatedResponse<IUser>>({
    queryKey: listQueryKey,
    queryFn: async ({ signal }) => {
      const service = await getUsersService();
      return service.findAllPage(
        {
          limit: ITEMS_PER_PAGE,
          page: currentPage,
          ...(search ? { search } : {}),
          ...(standing ? { standing } : {}),
          ...(sort ? { sort } : {}),
        },
        signal,
      );
    },
  });

  const users = usersPage?.items;
  const isRefreshing = isFetching && !isLoading;

  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (usersError) {
      logger.error('GET /users failed', usersError);
    }
  }, [usersError]);

  const refresh = () => {
    refetch();
  };

  const columns: TableColumn<IUser>[] = [
    {
      header: translate('columns.name'),
      key: 'name',
      sortable: true,
      render: (u: IUser) => (
        <NextLink
          aria-label={getUserDisplayName(u) ?? u.email}
          className="flex min-w-0 items-center gap-2.5 hover:underline"
          href={`${APP_ROUTES.ADMIN.CUSTOMERS.USERS}/${u.id}`}
        >
          <Avatar
            alt={getUserDisplayName(u) ?? u.email}
            name={getUserDisplayName(u) ?? u.email}
            size="md"
            src={u.avatar}
          />
          <span className="truncate">
            {getUserDisplayName(u) ?? EMPTY_VALUE}
          </span>
        </NextLink>
      ),
    },
    {
      header: translate('columns.email'),
      key: 'email',
      sortable: true,
      render: (u: IUser) => <UserEmail email={u.email} />,
    },
    {
      header: translate('columns.standing'),
      key: 'standing',
      render: (u: IUser) => <UserStandingBadge user={u} />,
    },
    {
      header: translate('columns.joined'),
      key: 'createdAt',
      sortable: true,
      render: (u: IUser) => <TableDateCell value={u.createdAt} />,
    },
    {
      header: translate('columns.lastConnected'),
      key: 'lastActiveAt',
      sortable: true,
      render: (u: IUser) => <TableDateCell value={u.lastActiveAt} />,
    },
  ];

  const actions: TableAction<IUser>[] = [
    {
      icon: <VenetianMask />,
      // The admin plugin rejects impersonating other admins, so hide the
      // action instead of offering a guaranteed 403 (this also covers the
      // operator's own row — superadmin-only surface, superadmin operator).
      isVisible: (u: IUser) => u.platformRole !== PlatformRole.SUPERADMIN,
      onClick: (u: IUser) => {
        void impersonateUser(u);
      },
      tooltip: translate('impersonate'),
    },
  ];

  return (
    <AdminPageShell
      title={translate('title')}
      icon={Users}
      search={
        <SearchField
          ariaLabel={translate('searchUsers')}
          onSearch={setSearch}
          placeholder={translate('searchUsers')}
          value={search}
        >
          <FilterMenu
            isAttached
            facets={[
              {
                defaultValue: ALL_STANDINGS,
                key: 'standing',
                label: translateStanding('label'),
                onChange: setStanding,
                options: [
                  { label: translateStanding('all'), value: ALL_STANDINGS },
                  ...STANDING_FILTERS.map((value) => ({
                    label: translateStanding(value),
                    value,
                  })),
                ],
                selection: 'single',
                value: standing ?? ALL_STANDINGS,
              },
            ]}
            onClear={() => setStanding(ALL_STANDINGS)}
          />
        </SearchField>
      }
      onRefresh={() => refresh()}
      isRefreshing={isRefreshing}
    >
      <AppTable<IUser>
        items={users || []}
        isLoading={isLoading}
        columns={columns}
        actions={actions}
        onSortChange={onSortChange}
        sortDirection={sortDirection}
        sortKey={sortKey}
        getRowKey={(u) => u.id}
        rowSidebar={{
          getId: (u) => u.id,
          getSubtitle: (u) => u.email || undefined,
          getTitle: (u) => getUserDisplayName(u) ?? EMPTY_VALUE,
          kind: 'user',
          render: (u) => (
            <UserDetailPanel
              user={u}
              onUpdated={(updated) => {
                queryClient.setQueryData<IPaginatedResponse<IUser>>(
                  listQueryKey,
                  (current) =>
                    current
                      ? {
                          ...current,
                          items: current.items.map((item) =>
                            item.id === updated.id ? updated : item,
                          ),
                        }
                      : current,
                );
                queryClient.setQueryData(['admin-user', updated.id], updated);
              }}
              onImpersonate={(target) => {
                void impersonateUser(target);
              }}
            />
          ),
        }}
        emptyLabel={translate('empty')}
      />
      <div className="mt-4">
        <AutoPagination
          showTotal
          totalLabel={translateTotal('users', { count: usersPage?.total ?? 0 })}
          totals={
            usersPage
              ? { totalDocs: usersPage.total, totalPages: usersPage.totalPages }
              : EMPTY_PAGE_TOTALS
          }
        />
      </div>
    </AdminPageShell>
  );
}
