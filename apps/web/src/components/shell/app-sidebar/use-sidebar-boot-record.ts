'use client';

import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { useMemo } from 'react';
import { useRailPreferencesContext } from '@/components/shell/rail-preferences.provider';
import { useAvailableRailApps } from '@/components/shell/use-available-rail-apps';
import { useFeatureFlagContext } from '@/hooks/feature-flags/provider';
import { useBootRecordWriter } from '@/lib/boot-record/use-boot-record-writer';
import type { BootRailSnapshot } from '@/props/layout/boot-record.props';
import type { SidebarBootRecordOptions } from '@/props/ui/app-sidebar.props';

/**
 * Keeps the device's record of who last used it, and where. BootRecordGuard
 * reads its user to clear this device's data when somebody else signs in, so
 * the sidebar, which is on every route, has to keep writing it.
 */
export function useSidebarBootRecord({
  brandAwareSlug,
  brandSlug,
  isAdminRoute,
  organizationSlug,
  showAdmin,
}: SidebarBootRecordOptions): void {
  const { installedAppIds, moduleAccess, modulePreferences } =
    useAvailableRailApps();
  const { isAssetGateLocked } = useAccessState();
  const { hiddenAppIds, pinnedAppIds, railAppOrder } =
    useRailPreferencesContext();
  const { flags } = useFeatureFlagContext();

  const snapshot = useMemo<BootRailSnapshot>(
    () => ({
      brandAwareSlug,
      brandSlug,
      flags,
      hiddenAppIds: [...hiddenAppIds],
      installedAppIds: installedAppIds ? [...installedAppIds] : undefined,
      isAssetGateLocked,
      moduleAccess,
      modulePreferences,
      pinnedAppIds: [...pinnedAppIds],
      railAppOrder: [...railAppOrder],
      showAdmin,
    }),
    [
      brandAwareSlug,
      brandSlug,
      flags,
      hiddenAppIds,
      installedAppIds,
      isAssetGateLocked,
      moduleAccess,
      modulePreferences,
      pinnedAppIds,
      railAppOrder,
      showAdmin,
    ],
  );
  // Admin is a different surface; only the app itself is remembered.
  useBootRecordWriter(isAdminRoute ? undefined : organizationSlug, snapshot);
}
