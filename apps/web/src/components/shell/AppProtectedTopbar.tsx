'use client';

import { APP_DISPLAY_LABELS } from '@genfeedai/contracts/constants';
import type { TopbarProps } from '@props/navigation/topbar.props';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';
import CloudSyncIndicator from '@/components/cloud-sync-indicator/CloudSyncIndicator';
import ScopeSwitcher from '@/components/menus/scope-switcher/ScopeSwitcher';
import AppTopbarFrame from '@/components/shell/AppTopbarFrame';
import GenerationToasts from '@/components/shell/GenerationToasts';
import TopbarAppsMenu from '@/components/shell/TopbarAppsMenu';
import TopbarPanelHeader from '@/components/shell/TopbarPanelHeader';
import TopbarPanelToggles from '@/components/shell/TopbarPanelToggles';
import { ShellPanelToggleSlot } from '@/components/shell/topbar-leading/shell-panel-toggle.context';
import TopbarBreadcrumbs from '@/components/topbars/breadcrumbs/TopbarBreadcrumbs';
import CreditsLiveSync from '@/components/topbars/credits-bar/CreditsLiveSync';
import TopbarCreditsStatus from '@/components/topbars/credits-bar/TopbarCreditsStatus';

const TOPBAR_BREADCRUMB_ROOT_LABELS: Record<
  NonNullable<TopbarProps['currentApp']>,
  string
> = {
  admin: APP_DISPLAY_LABELS.admin,
  ads: APP_DISPLAY_LABELS.ads,
  agent: APP_DISPLAY_LABELS.agent,
  analytics: APP_DISPLAY_LABELS.analytics,
  automation: APP_DISPLAY_LABELS.automation,
  clipper: APP_DISPLAY_LABELS.clipper,
  editor: APP_DISPLAY_LABELS.editor,
  library: APP_DISPLAY_LABELS.library,
  messages: APP_DISPLAY_LABELS.messages,
  motion: APP_DISPLAY_LABELS.motion,
  newsletter: APP_DISPLAY_LABELS.newsletter,
  playground: APP_DISPLAY_LABELS.playground,
  publishing: APP_DISPLAY_LABELS.publishing,
  discovery: APP_DISPLAY_LABELS.discovery,
  storyboard: APP_DISPLAY_LABELS.storyboard,
  turbo: APP_DISPLAY_LABELS.turbo,
  workspace: APP_DISPLAY_LABELS.workspace,
};

type AppProtectedTopbarChrome = 'app' | 'admin';

type AppProtectedTopbarProps = TopbarProps & {
  chrome?: AppProtectedTopbarChrome;
};

function AppProtectedTopbarContent({
  brandSlug,
  chrome = 'app',
  currentApp,
  isBesideMenu = false,
  isMenuOpen,
  onMenuToggle,
  orgSlug,
}: AppProtectedTopbarProps = {}) {
  const pathname = usePathname();
  // Settings routes (/:org/~/settings or /:org/:brand/settings) show
  // "Settings" as the breadcrumb root. Inspect the app-route segment so a
  // brand slug named "settings" cannot trigger the settings breadcrumb.
  const isAppsRoute = pathname?.split('/').filter(Boolean)[2] === 'apps';
  const isSettingsRoute =
    pathname?.split('/').filter(Boolean)[2] === 'settings';
  const translateApps = useTranslations('common.apps');

  const isAdminChrome = chrome === 'admin';
  // Breadcrumb fallback label only (the app rail's active state is path-based).
  const breadcrumbFallbackApp = isAdminChrome
    ? 'admin'
    : (currentApp ?? 'workspace');
  return (
    <AppTopbarFrame
      breadcrumb={
        isAppsRoute ? (
          <nav aria-label={translateApps('breadcrumbLabel')}>
            <span className="text-sm font-semibold">
              {translateApps('title')}
            </span>
          </nav>
        ) : (
          <TopbarBreadcrumbs
            fallbackRootLabel={
              TOPBAR_BREADCRUMB_ROOT_LABELS[breadcrumbFallbackApp]
            }
            rootLabel={isSettingsRoute ? 'Settings' : undefined}
          />
        )
      }
      isBesideMenu={isBesideMenu}
      isBreadcrumbOnPhone={isAppsRoute}
      isMenuOpen={isMenuOpen}
      onMenuToggle={onMenuToggle}
      panel={
        <TopbarPanelHeader>
          {/* The side panel's Notifications, Chat and Context toggles (⌘J opens Chat). */}
          <TopbarPanelToggles isAdminChrome={isAdminChrome} />

          {/* A page's own panel controls (the Agent's right column) end the bar. */}
          <ShellPanelToggleSlot />
        </TopbarPanelHeader>
      }
      scope={
        <ScopeSwitcher
          brandSlug={brandSlug}
          isAdminChrome={isAdminChrome}
          orgSlug={orgSlug}
          variant="compact"
        />
      }
      trailing={
        isAdminChrome ? null : (
          <>
            <CreditsLiveSync />

            {/* Out of credits, trial ended or running low: one pill, one action. */}
            <TopbarCreditsStatus />

            <TopbarAppsMenu orgSlug={orgSlug} />

            <GenerationToasts />

            <CloudSyncIndicator />
          </>
        )
      }
    />
  );
}

export default function AppProtectedTopbar(
  props: Parameters<typeof AppProtectedTopbarContent>[0],
) {
  return (
    <Suspense fallback={null}>
      <AppProtectedTopbarContent {...props} />
    </Suspense>
  );
}
