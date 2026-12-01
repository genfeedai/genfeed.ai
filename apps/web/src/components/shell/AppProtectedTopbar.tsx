'use client';

import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_DISPLAY_LABELS } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers';
import type { TopbarProps } from '@props/navigation/topbar.props';
import { Button } from '@ui/primitives/button';
import { Menu, X } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useCallback, useState } from 'react';
import CloudSyncIndicator from '@/components/cloud-sync-indicator/CloudSyncIndicator';
import { isPersonalSettingsPage } from '@/components/layouts/protected/app-protected-layout.settings-scope';
import OrganizationSwitcher from '@/components/menus/organization-switcher/OrganizationSwitcher';
import AppProtectedBrandSwitcher from '@/components/shell/AppProtectedBrandSwitcher';
import GenerationToasts from '@/components/shell/GenerationToasts';
import TopbarAppsMenu from '@/components/shell/TopbarAppsMenu';
import TopbarPanelToggles from '@/components/shell/TopbarPanelToggles';
import { useTopbarFit } from '@/components/shell/use-topbar-fit';
import TopbarBreadcrumbs from '@/components/topbars/breadcrumbs/TopbarBreadcrumbs';
import CreditsLiveSync from '@/components/topbars/credits-bar/CreditsLiveSync';
import TopbarCreditsStatus from '@/components/topbars/credits-bar/TopbarCreditsStatus';

const TOPBAR_BREADCRUMB_ROOT_LABELS: Record<
  NonNullable<TopbarProps['currentApp']>,
  string
> = {
  admin: APP_DISPLAY_LABELS.admin,
  agent: APP_DISPLAY_LABELS.agent,
  analytics: APP_DISPLAY_LABELS.analytics,
  automation: APP_DISPLAY_LABELS.automation,
  clipper: APP_DISPLAY_LABELS.clipper,
  editor: APP_DISPLAY_LABELS.editor,
  library: APP_DISPLAY_LABELS.library,
  messages: APP_DISPLAY_LABELS.messages,
  motion: APP_DISPLAY_LABELS.motion,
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
  isMenuOpen,
  onMenuToggle,
  orgSlug,
  pageControlsRef,
}: AppProtectedTopbarProps = {}) {
  const pathname = usePathname();
  // Settings routes (/:org/~/settings or /:org/:brand/settings) show
  // "Settings" as the breadcrumb root. Inspect the app-route segment so a
  // brand slug named "settings" cannot trigger the settings breadcrumb.
  const isAppsRoute = pathname?.split('/').filter(Boolean)[2] === 'apps';
  const isSettingsRoute =
    pathname?.split('/').filter(Boolean)[2] === 'settings';
  const { settings } = useBrand();
  const translateApps = useTranslations('common.apps');

  const { breadcrumbRef, fit, leadingRef, rowRef, trailingRef } =
    useTopbarFit();
  // The page's controls render into this slot; a divider follows them.
  const [hasPageControls, setHasPageControls] = useState(false);
  const pageControlsSlotRef = useCallback(
    (element: HTMLDivElement | null) => {
      pageControlsRef?.(element);
      if (!element) {
        return;
      }
      const sync = () => setHasPageControls(element.childElementCount > 0);
      sync();
      const observer = new MutationObserver(sync);
      observer.observe(element, { childList: true });
      return () => observer.disconnect();
    },
    [pageControlsRef],
  );

  const ToggleIcon = isMenuOpen ? X : Menu;
  const isAdminChrome = chrome === 'admin';
  // Breadcrumb fallback label only (the app rail's active state is path-based).
  const breadcrumbFallbackApp = isAdminChrome
    ? 'admin'
    : (currentApp ?? 'workspace');
  return (
    <header className="h-full w-full">
      {/* One row: organization and brand on the leading edge, the breadcrumb
          centred when both sides fit around it (else right after the
          switchers, else out of the row), then the page's controls, a
          divider and the account controls on the trailing edge. Every
          control is h-8. */}
      <div
        data-testid="app-protected-topbar-inner"
        data-breadcrumb-fit={fit}
        className={cn(
          'relative flex h-full w-full items-center gap-1 px-2 md:gap-3',
          fit === 'center' &&
            'md:grid md:grid-cols-[minmax(max-content,1fr)_auto_minmax(max-content,1fr)]',
        )}
        ref={rowRef}
      >
        <div
          className="flex min-w-0 items-center gap-1 md:gap-1.5"
          ref={leadingRef}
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

          <div className="flex min-w-0 items-center gap-1 md:gap-1.5">
            {isAdminChrome || isPersonalSettingsPage(pathname) ? null : (
              <div className="w-max min-w-0 max-w-52 md:shrink-0">
                <OrganizationSwitcher
                  compactOnMobile
                  subscriptionTier={settings?.subscriptionTier}
                />
              </div>
            )}

            <div className="w-max min-w-0 max-w-52 md:shrink-0">
              <AppProtectedBrandSwitcher
                brandSlug={brandSlug}
                isAdminChrome={isAdminChrome}
                orgSlug={orgSlug}
              />
            </div>
          </div>
        </div>

        <div
          className={cn(
            'min-w-0 flex-1 md:flex',
            fit === 'center' && 'md:flex-none md:justify-center',
            // Out of the row, but still measured so it can come back.
            fit === 'hidden' &&
              'md:pointer-events-none md:invisible md:absolute',
            !isAppsRoute && 'hidden',
          )}
          data-testid="app-protected-topbar-breadcrumb"
        >
          <div className="w-max min-w-0" ref={breadcrumbRef}>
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
        </div>

        <div
          className={cn(
            'flex min-w-0 shrink-0 items-center justify-end gap-1 md:gap-1.5',
            fit !== 'center' && 'ml-auto',
          )}
          ref={trailingRef}
        >
          {pageControlsRef ? (
            <>
              <div
                className="flex items-center gap-1.5 empty:hidden"
                data-testid="topbar-page-controls"
                ref={pageControlsSlotRef}
              />
              {hasPageControls ? (
                <span
                  aria-hidden="true"
                  className="mx-1 h-5 w-px shrink-0 bg-border"
                  data-testid="topbar-page-controls-divider"
                />
              ) : null}
            </>
          ) : null}
          <div className="flex min-w-0 items-center gap-1 md:gap-1.5">
            {!isAdminChrome ? <CreditsLiveSync /> : null}

            {/* Out of credits, trial ended or running low: one pill, one action. */}
            {!isAdminChrome ? <TopbarCreditsStatus /> : null}

            {!isAdminChrome ? <TopbarAppsMenu orgSlug={orgSlug} /> : null}
          </div>
          {!isAdminChrome ? <GenerationToasts /> : null}

          {/* Status only: it yields its slot to the agent toggle on phones.
              A box of its own, so the breadcrumb fit measures its width. */}
          {!isAdminChrome ? (
            <span className="hidden sm:inline-flex">
              <CloudSyncIndicator />
            </span>
          ) : null}

          {/* The side panel's Notifications, Chat and Context toggles (⌘J opens Chat). */}
          <TopbarPanelToggles isAdminChrome={isAdminChrome} />
        </div>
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
