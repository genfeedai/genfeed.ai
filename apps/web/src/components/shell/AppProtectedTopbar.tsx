'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_DISPLAY_LABELS } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers';
import type { TopbarProps } from '@props/navigation/topbar.props';
import { Button } from '@ui/primitives/button';
import { TOPBAR_CONTROL_GAP_CLASS } from '@ui-constants/shell-chrome.constant';
import { Menu, X } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';
import CloudSyncIndicator from '@/components/cloud-sync-indicator/CloudSyncIndicator';
import ScopeSwitcher from '@/components/menus/scope-switcher/ScopeSwitcher';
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

  const ToggleIcon = isMenuOpen ? X : Menu;
  const isAdminChrome = chrome === 'admin';
  // Breadcrumb fallback label only (the app rail's active state is path-based).
  const breadcrumbFallbackApp = isAdminChrome
    ? 'admin'
    : (currentApp ?? 'workspace');
  return (
    <header className="h-full w-full">
      {/* The page's header row, then the side panel's. Phones get one bar with
          the menu button and the brand switcher. Every control is h-8. */}
      <div
        data-testid="app-protected-topbar-inner"
        className={cn(
          'flex h-full w-full items-center gap-1 px-2 md:gap-0 md:pr-0',
          // Beside the open menu it lines up with the page's own title.
          isBesideMenu ? 'md:pl-6' : 'md:pl-1',
        )}
      >
        <div className="flex h-full min-w-0 flex-1 items-center gap-1 md:gap-3">
          <div
            className={cn(
              'pointer-events-auto flex min-w-0 items-center gap-1 md:gap-1.5',
              isBesideMenu && 'md:hidden',
            )}
          >
            {onMenuToggle ? (
              <Button
                type="button"
                variant={ButtonVariant.GHOST}
                size={ButtonSize.ICON}
                className="size-8 md:hidden"
                data-active={isMenuOpen ? 'true' : 'false'}
                ariaLabel={
                  isMenuOpen ? 'Close navigation menu' : 'Open navigation menu'
                }
                onClick={onMenuToggle}
                withWrapper={false}
              >
                <ToggleIcon className="size-4" />
              </Button>
            ) : null}

            {isBesideMenu ? null : (
              <ScopeSwitcher
                brandSlug={brandSlug}
                isAdminChrome={isAdminChrome}
                orgSlug={orgSlug}
                variant="compact"
              />
            )}
          </div>

          <div
            className={cn(
              'pointer-events-auto min-w-0 flex-1 md:flex',
              !isAppsRoute && 'hidden',
            )}
            data-testid="app-protected-topbar-breadcrumb"
          >
            {isAppsRoute ? (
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
            )}
          </div>

          <div
            className={cn(
              'pointer-events-auto ml-auto flex min-w-0 shrink-0 items-center justify-end',
              TOPBAR_CONTROL_GAP_CLASS,
            )}
            data-testid="app-protected-topbar-trailing"
          >
            {!isAdminChrome ? <CreditsLiveSync /> : null}

            {/* Out of credits, trial ended or running low: one pill, one action. */}
            {!isAdminChrome ? <TopbarCreditsStatus /> : null}

            {!isAdminChrome ? <TopbarAppsMenu orgSlug={orgSlug} /> : null}

            {!isAdminChrome ? <GenerationToasts /> : null}

            {!isAdminChrome ? <CloudSyncIndicator /> : null}
          </div>
        </div>

        <TopbarPanelHeader>
          {/* The side panel's Notifications, Chat and Context toggles (⌘J opens Chat). */}
          <TopbarPanelToggles isAdminChrome={isAdminChrome} />

          {/* A page's own panel controls (the Agent's right column) end the bar. */}
          <ShellPanelToggleSlot />
        </TopbarPanelHeader>
      </div>
    </header>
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
