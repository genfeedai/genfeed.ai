'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  DEFAULT_PLATFORM_FLAGS,
  type PlatformFlagKey,
  parsePlatformFlags,
  resolvePlatformFlags,
} from '@genfeedai/contracts/constants';
import type { IPlatformFlags } from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AdminOrganizationAppsReportService } from '@services/admin/organization-apps-report.service';
import { AdminPlatformSettingsService } from '@services/admin/platform-settings.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQueryClient } from '@tanstack/react-query';
import SearchField from '@ui/content/search-field/SearchField';
import Table from '@ui/display/table/Table';
import AdminPageShell from '@ui/layout/admin-page-shell/AdminPageShell';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { ToggleRight } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import { useCallback, useMemo, useState } from 'react';
import { useAdminSearchParam } from '@/components/content/admin-filters/useAdminSearchParam';
import type {
  AdminFlagAccess,
  AdminFlagRow,
} from '@/features/admin/props/admin-flags.props';
import { notifyPlatformFlagsChanged } from '@/lib/platform-flags/platform-flags-sync';
import AdminFlagAccessControl from './admin-flag-access-control';
import { buildAdminFlagAudience } from './admin-flag-audience';
import AdminFlagName from './admin-flag-name';
import {
  accessOf,
  buildAdminFlagRows,
  seenByAccessOf,
} from './admin-flag-rows';
import AdminFlagSeenBy from './admin-flag-seen-by';
import { useAdminFlagAccessParam } from './use-admin-flag-access-param';

const PLATFORM_FLAGS_KEY = ['admin', 'platform-flags'] as const;
const ORGANIZATION_APPS_KEY = ['admin', 'organization-apps-report'] as const;

const FLAG_ROWS = buildAdminFlagRows();
const ACCESS_FILTERS: readonly AdminFlagAccess[] = [
  'off',
  'preview',
  'released',
];

/**
 * Admin → Flags (#5468): every platform-wide switch as one row. A module and
 * its release switch share a row with one choice, Off, Preview or Released,
 * and the Seen by column lists the organizations that see it. Each change saves
 * at once, like a PostHog toggle, with no success toast (the control is the
 * confirmation); every control is locked until the save lands. The API and
 * every app shell pick the change up within the settings cache TTL.
 */
export default function AdminFlagsPage() {
  const translate = useTranslations('pages.adminFlags');
  const notificationsService = NotificationsService.getInstance();
  const { search, setSearch } = useAdminSearchParam();
  const { access: accessFilter, setAccess: setAccessFilter } =
    useAdminFlagAccessParam();
  const getPlatformSettingsService = useAuthedService((token: string) =>
    AdminPlatformSettingsService.getInstance(token),
  );
  const queryClient = useQueryClient();
  // Cached: coming back to Flags paints the stored switches while they
  // refresh, with no skeleton.
  const flagsQuery = useAuthedQuery({
    queryFn: async (service, signal) => {
      try {
        const settings = await service.getSettings(signal);
        return parsePlatformFlags(settings.flags);
      } catch (error) {
        if (!signal.aborted) {
          logger.error('Failed to load platform flags', error);
        }
        throw error;
      }
    },
    queryKey: PLATFORM_FLAGS_KEY,
    service: (token: string) => AdminPlatformSettingsService.getInstance(token),
  });
  // The organizations behind Seen by. A failed read leaves the column blank;
  // it never blocks the switches.
  const audienceQuery = useAuthedQuery({
    queryFn: async (service, signal) => {
      try {
        return await service.getReport(signal);
      } catch (error) {
        if (!signal.aborted) {
          logger.error('Failed to load organization apps report', error);
        }
        throw error;
      }
    },
    queryKey: ORGANIZATION_APPS_KEY,
    retry: false,
    service: (token: string) =>
      AdminOrganizationAppsReportService.getInstance(token),
  });
  const {
    error: loadError,
    isError,
    isFetching,
    isLoading,
    refetch,
  } = flagsQuery;
  const flags = flagsQuery.data ?? DEFAULT_PLATFORM_FLAGS;
  // Never show the defaults as if they were stored: on a failed read the
  // controls stay hidden and the API's reason (e.g. the admin IP allowlist)
  // shows.
  const loadErrorMessage = isError
    ? getJsonApiErrorMessage(loadError, translate('loadErrorFallback'))
    : null;
  const isRefreshing = isFetching && !isLoading;
  const [isSaving, setIsSaving] = useState(false);

  const setCachedFlags = useCallback(
    (next: IPlatformFlags) => {
      queryClient.setQueriesData<IPlatformFlags>(
        { queryKey: PLATFORM_FLAGS_KEY },
        next,
      );
    },
    [queryClient],
  );

  const handleRefresh = useCallback(async () => {
    await Promise.all([refetch(), audienceQuery.refetch()]);
  }, [audienceQuery, refetch]);

  async function handleChange(
    patch: Partial<Record<PlatformFlagKey, boolean>>,
  ): Promise<void> {
    const previous = flags;
    // A refresh still in flight must not land over the optimistic change.
    await queryClient.cancelQueries({ queryKey: PLATFORM_FLAGS_KEY });
    setCachedFlags({ ...flags, ...patch });
    setIsSaving(true);

    try {
      const service = await getPlatformSettingsService();
      const updated = await service.updateSettings({ flags: patch });
      setCachedFlags(parsePlatformFlags(updated.flags));
      // Open shells in this browser re-read the flags now; others within a minute.
      notifyPlatformFlagsChanged();
    } catch (error) {
      logger.error('Failed to save platform flag', error);
      setCachedFlags(previous);
      notificationsService.error(
        getJsonApiErrorMessage(error, translate('saveError')),
      );
    } finally {
      setIsSaving(false);
    }
  }

  const effectiveFlags = resolvePlatformFlags(flags);

  // Flags are a fixed catalog, so the search and the access filter narrow the
  // rows in memory.
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return FLAG_ROWS.filter((row) => {
      const isTextMatch =
        term === '' ||
        [row.enabledKey, row.releaseKey, row.flagKey].some(
          (key) =>
            key !== undefined &&
            [
              key,
              translate(`flags.${key}.label`),
              translate(`flags.${key}.description`),
            ].some((text) => text.toLowerCase().includes(term)),
        );
      return (
        isTextMatch &&
        (accessFilter === 'all' || accessOf(row, flags) === accessFilter)
      );
    });
  }, [accessFilter, flags, search, translate]);

  function renderContent(): ReactElement {
    if (loadErrorMessage) {
      return (
        <Alert variant="destructive" className="max-w-xl" icon={false}>
          <AlertTitle>{translate('loadErrorTitle')}</AlertTitle>
          <AlertDescription>{loadErrorMessage}</AlertDescription>
        </Alert>
      );
    }

    return (
      <Table<AdminFlagRow>
        ariaLabel={translate('title')}
        columns={[
          {
            header: translate('columns.flag'),
            key: 'flagKey',
            render: (row) => (
              <AdminFlagName
                effectiveFlags={effectiveFlags}
                flags={flags}
                row={row}
              />
            ),
            sortable: false,
          },
          {
            className: 'w-64',
            header: translate('columns.access'),
            key: 'enabledKey',
            render: (row) => (
              <AdminFlagAccessControl
                flags={flags}
                isSaving={isSaving}
                onChange={handleChange}
                row={row}
              />
            ),
            sortable: false,
          },
          {
            className: 'w-56',
            header: translate('columns.seenBy'),
            key: 'releaseKey',
            render: (row) => (
              <AdminFlagSeenBy
                access={seenByAccessOf(row, flags, effectiveFlags)}
                audience={
                  audienceQuery.data
                    ? buildAdminFlagAudience(audienceQuery.data, row)
                    : null
                }
                row={row}
              />
            ),
            sortable: false,
          },
        ]}
        emptyLabel={translate('searchEmpty')}
        framed={false}
        getRowKey={(row) => row.flagKey}
        isLoading={isLoading}
        items={isLoading ? [] : rows}
      />
    );
  }

  return (
    <AdminPageShell
      title={translate('title')}
      icon={ToggleRight}
      search={
        <SearchField
          ariaLabel={translate('search')}
          onSearch={setSearch}
          placeholder={translate('search')}
          value={search}
        >
          <FilterMenu
            isAttached
            facets={[
              {
                defaultValue: 'all',
                key: 'access',
                label: translate('columns.access'),
                onChange: (value) =>
                  setAccessFilter(value as AdminFlagAccess | 'all'),
                options: [
                  { label: translate('filterAll'), value: 'all' },
                  ...ACCESS_FILTERS.map((access) => ({
                    label: translate(`access.${access}`),
                    value: access,
                  })),
                ],
                selection: 'single',
                value: accessFilter,
              },
            ]}
            onClear={() => setAccessFilter('all')}
          />
        </SearchField>
      }
      secondaryActions={
        <Button asChild size={ButtonSize.SM} variant={ButtonVariant.SECONDARY}>
          <Link href={APP_ROUTES.ADMIN.CUSTOMERS.ORGANIZATIONS}>
            {translate('manageOrganizations')}
          </Link>
        </Button>
      }
      onRefresh={handleRefresh}
      isRefreshing={isRefreshing}
    >
      {renderContent()}
    </AdminPageShell>
  );
}
