'use client';

import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { getBrandEntityId } from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
import { useOptionalUser } from '@genfeedai/contexts/user/user-context/user-context';
import { PlatformRole } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createOrganizationAppRoute,
} from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useCallback, useMemo } from 'react';
import { AppRail } from '@/components/shell/app-rail/AppRail';
import RailAccount from '@/components/shell/app-rail/RailAccount';
import {
  clearUnseenGenerations,
  useUnseenGenerationCount,
} from '@/components/shell/generation-unseen.store';
import { useRailPreferencesContext } from '@/components/shell/rail-preferences.provider';
import { resolveShellScope } from '@/components/shell/shell-scope';
import {
  useAvailableRailApps,
  useHasAppsBeyondDashboard,
} from '@/components/shell/use-available-rail-apps';
import { useMessagesUnreadCount } from '@/components/shell/use-messages-unread-count';
import { useWorkspaceInboxCount } from '@/hooks/data/tasks/use-workspace-inbox-count';
import { useFeatureFlagContext } from '@/hooks/feature-flags/provider';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import {
  captureAppRailNavigation,
  captureAppRailReorder,
} from '@/lib/analytics/app-rail-analytics';
import { useBootRecordWriter } from '@/lib/boot-record/use-boot-record-writer';
import { getDesktopBridge } from '@/lib/desktop/runtime';
import {
  appendSearchParamsToHref,
  pickOperatorTaskContextSearchParams,
} from '@/lib/navigation/operator-shell';
import { resolveWorkspaceSurfaceLaunch } from '@/lib/workspace-shell/workspace-surface-launcher';
import type { BootRailSnapshot } from '@/props/layout/boot-record.props';
import type { AppProtectedRailProps } from '@/props/ui/app-rail.props';

function AppProtectedRailContent({
  brandSlug,
  isAdminChrome = false,
  onNavigate,
  orgSlug,
}: AppProtectedRailProps) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const { brandId, brands, selectedBrand } = useBrand();
  const {
    installedAppIds,
    moduleAccess,
    modulePreferences,
    releaseVisibility,
  } = useAvailableRailApps();
  const hasAppsBeyondDashboard = useHasAppsBeyondDashboard();
  const { isAssetGateLocked, isSuperAdmin } = useAccessState();
  const isDesktop = useIsDesktopClient();
  const hasPlatformRole =
    useOptionalUser()?.currentUser?.platformRole === PlatformRole.SUPERADMIN;
  // Super-admin power is judged on the caller's IP. Desktop reaches the API
  // through the app origin's `/v1` rewrite, which hides that address, so the
  // API never grants it there. The account role still earns the Admin entry,
  // and it opens in the system browser, where the address is the member's own.
  const isAdminInBrowser = isDesktop && hasPlatformRole && !isSuperAdmin;
  const { brandSlug: resolvedBrandSlug, orgSlug: resolvedOrgSlug } =
    useOrgUrl();
  const { brandAwareAppSlug, effectiveBrandSlug, effectiveOrgSlug } =
    resolveShellScope({
      brandId,
      brandSlug,
      brands,
      orgSlug,
      resolvedBrandSlug,
      resolvedOrgSlug,
      selectedBrand,
    });
  // The Apps page lists every app; More links to it once there is any beyond
  // the dashboard.
  const appsHref =
    effectiveOrgSlug && hasAppsBeyondDashboard
      ? createOrganizationAppRoute(effectiveOrgSlug, APP_ROUTES.APPS.ROOT)
      : undefined;
  const workspaceCount = useWorkspaceInboxCount();
  const unseenGenerations = useUnseenGenerationCount();
  const isLibraryAssetsOpen = Boolean(
    pathname?.includes(APP_ROUTES.LIBRARY.ASSETS),
  );
  // The dot is hidden while the assets are on screen; opening the Library from
  // the rail (or the toast's Open button) is what clears it for good.
  const libraryCount = isLibraryAssetsOpen ? 0 : unseenGenerations;
  const translateRail = useTranslations('common.appRail');
  const translateMessages = useTranslations('common.messages');
  // The Messages item opens the brand in the URL, else the org-wide inbox:
  // the badge counts the same scope. While the route names a brand but
  // `brands` hasn't loaded it yet, the scope is unresolved — never fall back
  // to the org-wide count in that gap, or the badge flashes the wrong number
  // before swapping to the brand-scoped one once brands load.
  const messagesBadgeBrand = effectiveBrandSlug
    ? brands.find((brand) => brand.slug === effectiveBrandSlug)
    : undefined;
  const isMessagesBadgeScopeResolved =
    !effectiveBrandSlug || Boolean(messagesBadgeBrand);
  const messagesBadgeBrandId = messagesBadgeBrand
    ? getBrandEntityId(messagesBadgeBrand) || undefined
    : undefined;
  const messagesUnreadCount = useMessagesUnreadCount(
    messagesBadgeBrandId,
    isMessagesBadgeScopeResolved,
  );

  const currentHref = appendSearchParamsToHref(
    pathname,
    new URLSearchParams(searchParams.toString()),
  );
  const {
    hiddenAppIds,
    pinnedAppIds,
    railAppOrder,
    setRailAppOrder,
    togglePin,
  } = useRailPreferencesContext();
  const preservedTaskSearch = pickOperatorTaskContextSearchParams(
    new URLSearchParams(searchParams.toString()),
  ).toString();
  const resolveRailNavigation = useCallback(
    (destinationHref: string) => {
      const launch = resolveWorkspaceSurfaceLaunch({
        currentHref,
        destinationHref,
        threadId: searchParams.get('thread'),
      });

      // A destination the shell registry does not know (an org-level app
      // entry such as `~/storyboard`, resolved by its own route) must
      // keep its own link, not fall back to the current page.
      return {
        announcement: launch.announcement,
        href: launch.registryKey === null ? destinationHref : launch.href,
      };
    },
    [currentHref, searchParams],
  );

  const handleNavigationEvent = useCallback(
    (event: Parameters<typeof captureAppRailNavigation>[0]) => {
      if (event.to_app === 'library') clearUnseenGenerations();
      captureAppRailNavigation(event);
    },
    [],
  );

  const { flags: platformFlags } = useFeatureFlagContext();
  const showAdmin = isAdminChrome || isSuperAdmin || isAdminInBrowser;
  // The admin rail is a different surface; only the app rail is remembered.
  const bootRailSnapshot = useMemo<BootRailSnapshot>(
    () => ({
      brandAwareSlug: brandAwareAppSlug,
      brandSlug: effectiveBrandSlug,
      flags: platformFlags,
      hiddenAppIds: [...hiddenAppIds],
      installedAppIds: installedAppIds ? [...installedAppIds] : undefined,
      isAssetGateLocked,
      moduleAccess,
      modulePreferences,
      pinnedAppIds: [...pinnedAppIds],
      railAppOrder: [...railAppOrder],
      releaseVisibility,
      showAdmin,
    }),
    [
      brandAwareAppSlug,
      effectiveBrandSlug,
      hiddenAppIds,
      installedAppIds,
      isAssetGateLocked,
      moduleAccess,
      modulePreferences,
      pinnedAppIds,
      platformFlags,
      railAppOrder,
      releaseVisibility,
      showAdmin,
    ],
  );
  useBootRecordWriter(
    isAdminChrome ? undefined : effectiveOrgSlug,
    bootRailSnapshot,
  );

  const openAdminInBrowser = useCallback((href: string) => {
    void getDesktopBridge()?.app.openExternalPath(href);
  }, []);

  if (!effectiveOrgSlug) {
    return null;
  }

  return (
    <AppRail
      surface={onNavigate ? 'drawer' : 'desktop'}
      onNavigationEvent={handleNavigationEvent}
      onReorderEvent={captureAppRailReorder}
      footer={<RailAccount />}
      appsHref={appsHref}
      badges={{
        workspace: {
          count: workspaceCount,
          kind: 'dot',
          label: translateRail('workspaceBadge', { count: workspaceCount }),
        },
        library: {
          count: libraryCount,
          kind: 'dot',
          label: translateRail('libraryBadge', { count: libraryCount }),
        },
        messages: {
          count: messagesUnreadCount,
          label: translateMessages('unreadBadge', {
            count: messagesUnreadCount,
          }),
        },
      }}
      brandAwareSlug={brandAwareAppSlug}
      brandSlug={effectiveBrandSlug}
      currentPath={pathname}
      isAdminChrome={isAdminChrome}
      installedAppIds={installedAppIds}
      isAssetGateLocked={isAssetGateLocked}
      moduleAccess={moduleAccess}
      modulePreferences={modulePreferences}
      releaseVisibility={releaseVisibility}
      hiddenAppIds={hiddenAppIds}
      onNavigate={onNavigate}
      onOpenAdminExternally={isAdminInBrowser ? openAdminInBrowser : undefined}
      onRailAppOrderChange={setRailAppOrder}
      onTogglePin={togglePin}
      orgSlug={effectiveOrgSlug}
      pinnedAppIds={pinnedAppIds}
      railAppOrder={railAppOrder}
      preservedSearch={preservedTaskSearch || undefined}
      resolveNavigation={resolveRailNavigation}
      showAdmin={showAdmin}
    />
  );
}

export default function AppProtectedRail(props: AppProtectedRailProps) {
  return (
    <Suspense fallback={null}>
      <AppProtectedRailContent {...props} />
    </Suspense>
  );
}
