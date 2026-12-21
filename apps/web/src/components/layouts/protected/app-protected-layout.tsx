'use client';

import {
  AppAssetCatalogBoundary,
  renderAppGlobalModal,
} from '@app-i18n/AppGlobalModalIntlBoundary';
import { CommandPaletteProvider } from '@contexts/features/command-palette.provider';
import { AgentDockProvider } from '@contexts/ui/agent-dock-context';
import { useAssetSelection } from '@contexts/ui/asset-selection.context';
import {
  BreadcrumbLeafProvider,
  useBreadcrumbLeaf,
} from '@contexts/ui/breadcrumb-leaf-context';
import { ContextSidebarProvider } from '@contexts/ui/context-sidebar-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { AppContext } from '@genfeedai/contracts/interfaces';
import type { LayoutProps } from '@props/layout/layout.props';
import type { ProtectedBootstrapData } from '@props/layout/protected-bootstrap.props';
import type { TopbarProps } from '@props/navigation/topbar.props';
import { logger } from '@services/core/logger.service';
import { ErrorBoundary } from '@ui/display/error-boundary/ErrorBoundary';
import { ErrorFallback } from '@ui/error/ErrorFallback';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import '@/components/agent/page-controls-bridge';
import AnalyticsOrganizationSync from '@/components/analytics/AnalyticsOrganizationSync';
import ProductionDataBanner from '@/components/banners/production-data/ProductionDataBanner';
import { CommandPaletteInitializer } from '@/components/command-palette/command-palette-initializer/CommandPaletteInitializer';
import { PageCommandsBridge } from '@/components/command-palette/page-commands-bridge/PageCommandsBridge';
import ConsentSlot from '@/components/consent/ConsentSlot';
import OnboardingGuard from '@/components/guards/onboarding/OnboardingGuard';
import AppLayout from '@/components/layouts/app/AppLayout';
import AppProtectedTopbar from '@/components/shell/AppProtectedTopbar';
import AppProtectedSidebar from '@/components/shell/app-sidebar/AppProtectedSidebar';
import { InstalledAppsProvider } from '@/components/shell/installed-apps.provider';
import { RailPreferencesProvider } from '@/components/shell/rail-preferences.provider';
import SidebarScopeSwitchers from '@/components/shell/SidebarScopeSwitchers';
import WorkspaceFrameSkeleton from '@/components/shell/workspace-frame-skeleton/WorkspaceFrameSkeleton';
import WorkspacePagePending from '@/components/shell/workspace-frame-skeleton/WorkspacePagePending';
import { AgentThreadDirectoryProvider } from '@/components/workspace-shell/agent-thread-directory.provider';
import {
  WorkspaceNavPanelProvider,
  WorkspaceNavPanelTarget,
} from '@/components/workspace-shell/WorkspaceNavPanelContext';
import { useSettingsCommandsRegistration } from '@/features/settings/search/use-settings-commands-registration';
import StreakNotificationsBridge from '@/features/streaks/components/StreakNotificationsBridge';
import { normalizeProtectedPathname } from '@/lib/navigation/operator-shell';
import {
  captureWorkspaceShellError,
  captureWorkspaceShellPerformance,
} from '@/lib/workspace-shell/workspace-shell-telemetry';
import type { SidebarNavPanel } from '@/props/navigation/menu.props';
import ProtectedProviders from '@/providers/protected-providers/protected-providers';
import {
  extractRunId,
  truncateBreadcrumbLabel,
} from './app-protected-layout.breadcrumb';
import AssetGateGuard from './asset-gate-guard';
import GlobalTaskComposer from './GlobalTaskComposer';
import ImpersonationBanner from './impersonation-banner';
import {
  AgentPageContextBridge,
  AgentThreadBreadcrumbBridge,
  AgentThreadCommandsBridge,
  resolveAgentBreadcrumbKey,
} from './ProtectedShellAgentBridges';
import {
  isProtectedEditorCanvasRoute,
  isProtectedWorkspaceRoute,
} from './protected-route-kind';
import TaskContextProtectedSidebar from './TaskContextProtectedSidebar';
import { useAppProtectedLayout } from './useAppProtectedLayout';

const TRAILING_SLASH_PATTERN = /\/$/;

// Lazy: the modal pulls in the Connectors page catalogs, which stay out of the
// eager layout graph. It renders nothing until `?connectors=` is in the URL.
// The Connect account dialog opens alone from `?connect-account=`.
const LazyConnectAccountDialogHost = dynamic(
  () =>
    import('@/features/connectors/connect-account/ConnectAccountDialogHost'),
  { ssr: false },
);
const LazyConnectorsModal = dynamic(
  () => import('@/features/connectors/modal/ConnectorsModal'),
  { ssr: false },
);

const LazyAgentResultModal = dynamic(
  () => import('@/features/agent-result-modal/AgentResultModal'),
  { ssr: false },
);
const LazySettingsModal = dynamic(
  () => import('@/features/settings/modal/SettingsModal'),
  { ssr: false },
);

const LazyUniversalWorkspaceShell = dynamic(
  () => import('@/components/workspace-shell/UniversalWorkspaceShell'),
  {
    loading: () => <WorkspacePagePending />,
  },
);

const LazyCommandPalette = dynamic(
  () =>
    import('@/components/command-palette/command-palette/CommandPalette').then(
      (mod) => mod.CommandPalette,
    ),
  { ssr: false },
);

const LazyLibrarySidebarNav = dynamic(
  () =>
    import(
      '@app/(protected)/[orgSlug]/[brandSlug]/library/library-sidebar-nav'
    ),
  { ssr: false },
);

const LazyIngredientSidebarPanel = dynamic(
  () => import('@/components/ingredients/inspector/IngredientSidebarPanel'),
  { ssr: false },
);

// Mounted only while an ingredient is selected, so the library catalog the
// inspector needs loads on first use rather than on every protected page.
function IngredientSidebar() {
  const { selectedIngredient } = useAssetSelection();

  if (!selectedIngredient) {
    return null;
  }

  return (
    <AppAssetCatalogBoundary>
      <LazyIngredientSidebarPanel />
    </AppAssetCatalogBoundary>
  );
}

function AdminAppProtectedTopbar(props: TopbarProps) {
  return <AppProtectedTopbar {...props} chrome="admin" currentApp="admin" />;
}

function SettingsCommandsBridge({ currentApp }: { currentApp?: AppContext }) {
  useSettingsCommandsRegistration(currentApp);

  return null;
}

interface AppLayoutWithDynamicMenuProps extends LayoutProps {
  initialBootstrap?: ProtectedBootstrapData | null;
}

function AppLayoutWithDynamicMenu({
  children,
  initialBootstrap,
}: AppLayoutWithDynamicMenuProps) {
  const translate = useTranslations('pages.organizationLanding');
  const { brands, organizationId, selectedBrand, isBrandScopeResolved } =
    useBrand();
  const sidebarPathname = usePathname();

  const {
    isAdminRoute,
    isAnalyticsRoute,
    isConversationRoute,
    isEditorCanvasRoute,
    isLibraryRoute,
    isMessagesRoute,
    isOrgRoute,
    isDiscoveryRoute,
    isSettingsRoute,
    isStudioRoute,
    isAutomationRoute,
    isWorkspaceRoute,
    currentApp,
    orgSlug,
    brandSlug,
    rawPathname,
    role,
    settingsScope,
    agentApiService,
    adminMenuItems,
    analyticsMenuItems,
    libraryMenuItems,
    menuItems,
    orgMenuItems,
    publishingMenuItems,
    discoveryMenuItems,
    secondaryMenuItems,
    settingsMenuItems,
    studioMenuItems,
    automationMenuItems,
    messagesMenuItems,
    isPublishingRoute,
    handleNavigate,
    isDesktopShell,
    isUniversalWorkspaceShell,
    workspaceShellRoute,
  } = useAppProtectedLayout(initialBootstrap);
  // Whether the workspace shell body is up — not whether the app has a frame.
  // The frame is permanent: sidebar, topbar and error boundary are decided by
  // the route alone, so nothing below waits on this to render chrome.
  const isWorkspaceShellMounted =
    isUniversalWorkspaceShell && agentApiService !== null;
  const hasCapturedPerformanceRef = useRef(false);

  // use-effect-audit: ignore reports to analytics, an external system
  useEffect(() => {
    if (
      hasCapturedPerformanceRef.current ||
      !isWorkspaceShellMounted ||
      typeof performance === 'undefined'
    ) {
      return;
    }

    hasCapturedPerformanceRef.current = true;
    captureWorkspaceShellPerformance({
      deviceClass:
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(max-width: 767px)').matches
          ? 'mobile'
          : 'desktop',
      durationMs: Math.max(0, Math.round(performance.now())),
      routeClass: workspaceShellRoute?.telemetryClass ?? 'management',
    });
  }, [isWorkspaceShellMounted, workspaceShellRoute?.telemetryClass]);

  // Render Library nav in-shell (not via portal). The empty-portal pattern left
  // the column blank when portalTarget never attached (refresh, race, layout
  // order). LibrarySidebarNav is self-contained and does not need the page tree.
  const libraryNavPanel = useMemo<SidebarNavPanel | null>(
    () =>
      isLibraryRoute
        ? {
            render: () => (
              <div
                className="flex h-full min-h-0 flex-col"
                data-testid="library-nav-panel"
              >
                <LazyLibrarySidebarNav />
              </div>
            ),
            sectionLabel: 'Library',
          }
        : null,
    [isLibraryRoute],
  );
  const isMessagesInboxRoute =
    isMessagesRoute &&
    sidebarPathname
      .replace(TRAILING_SLASH_PATTERN, '')
      .endsWith(APP_ROUTES.MESSAGES.ROOT);
  const messagesNavPanel = useMemo<SidebarNavPanel | null>(
    () =>
      isMessagesInboxRoute
        ? {
            render: () => <WorkspaceNavPanelTarget />,
          }
        : null,
    [isMessagesInboxRoute],
  );
  const activeNavPanel = libraryNavPanel ?? messagesNavPanel;

  // The open page's own menu. The sidebar shows it in place of the threads.
  const moduleMenu = useMemo(() => {
    // A page that belongs to no app (Apps, Connectors, a platform's page) has
    // no menu of its own, so the threads stay instead of another app's menu.
    if (
      currentApp === 'workspace' &&
      !isWorkspaceRoute &&
      !isAdminRoute &&
      !isSettingsRoute
    ) {
      return undefined;
    }

    // A Studio app with a single page has nothing to navigate between, so the
    // threads stay instead of a one-item menu.
    if (isStudioRoute && studioMenuItems.length <= 1) {
      return undefined;
    }

    // Messages lists its conversations only on the inbox. Its other pages have
    // no menu of their own, so the main menu stays.
    if (
      isMessagesRoute &&
      !isMessagesInboxRoute &&
      messagesMenuItems.length === 0
    ) {
      return undefined;
    }

    // The agent's own menu is the thread list.
    if (isConversationRoute) {
      return undefined;
    }

    return (
      <TaskContextProtectedSidebar
        currentApp={currentApp}
        isAdminRoute={isAdminRoute}
        isAnalyticsRoute={isAnalyticsRoute}
        isLibraryRoute={isLibraryRoute}
        isMessagesRoute={isMessagesRoute}
        isOrgRoute={isOrgRoute}
        isPublishingRoute={isPublishingRoute}
        isDiscoveryRoute={isDiscoveryRoute}
        isSettingsRoute={isSettingsRoute}
        isStudioRoute={isStudioRoute}
        isAutomationRoute={isAutomationRoute}
        settingsScope={settingsScope}
        adminMenuItems={adminMenuItems}
        analyticsMenuItems={analyticsMenuItems}
        libraryMenuItems={libraryMenuItems}
        menuItems={menuItems}
        orgMenuItems={orgMenuItems}
        publishingMenuItems={publishingMenuItems}
        discoveryMenuItems={discoveryMenuItems}
        secondaryMenuItems={secondaryMenuItems}
        settingsMenuItems={settingsMenuItems}
        studioMenuItems={studioMenuItems}
        automationMenuItems={automationMenuItems}
        messagesMenuItems={messagesMenuItems}
        navPanel={activeNavPanel}
      />
    );
  }, [
    adminMenuItems,
    analyticsMenuItems,
    currentApp,
    activeNavPanel,
    isAdminRoute,
    isAnalyticsRoute,
    isConversationRoute,
    isLibraryRoute,
    isMessagesInboxRoute,
    isMessagesRoute,
    isOrgRoute,
    isPublishingRoute,
    isDiscoveryRoute,
    isSettingsRoute,
    isStudioRoute,
    isWorkspaceRoute,
    isAutomationRoute,
    libraryMenuItems,
    menuItems,
    messagesMenuItems,
    orgMenuItems,
    publishingMenuItems,
    discoveryMenuItems,
    secondaryMenuItems,
    settingsMenuItems,
    settingsScope,
    studioMenuItems,
    automationMenuItems,
  ]);

  // The sidebar is the only app navigation, so every route keeps it. AppLayout
  // reads the folded width from the element: closed, the column is gone.
  const menuComponent = useMemo(
    () => (
      <AppProtectedSidebar
        brandSlug={brandSlug}
        collapsedSidebarWidth={0}
        isAdminRoute={isAdminRoute}
        moduleMenu={moduleMenu}
        orgSlug={orgSlug}
      />
    ),
    [brandSlug, isAdminRoute, moduleMenu, orgSlug],
  );
  const topbarComponent = isAdminRoute
    ? AdminAppProtectedTopbar
    : AppProtectedTopbar;
  const navigationMenuItems = isAdminRoute
    ? adminMenuItems
    : isSettingsRoute
      ? settingsMenuItems
      : isLibraryRoute
        ? libraryMenuItems
        : isStudioRoute
          ? studioMenuItems
          : isAutomationRoute
            ? automationMenuItems
            : isMessagesRoute
              ? messagesMenuItems
              : isAnalyticsRoute
                ? analyticsMenuItems
                : isDiscoveryRoute
                  ? discoveryMenuItems
                  : isOrgRoute
                    ? orgMenuItems
                    : menuItems;
  const shellBanner = (
    <>
      {/* Unconditional: the "Viewing as {user}" state must survive every
          route the impersonated session can reach, not a subset. */}
      <ImpersonationBanner />
      {isDesktopShell ? null : <ProductionDataBanner />}
      <ConsentSlot />
    </>
  );
  // Brand settings: Settings / <brand label> / <page>.
  // Org settings: Settings / <org label> / <page> (General vs brand Profile).
  // Registry seeds parent as :brandSlug / :orgSlug; prefer live display names.
  // Agent conversation: Agent / <thread title, 25 chars>.
  // Storyboard run: Storyboard / <run title, 25 chars>, published by the page.
  const breadcrumbLeaf = useBreadcrumbLeaf();
  const layoutBreadcrumb = useMemo(() => {
    const breadcrumb = workspaceShellRoute?.breadcrumb;
    if (!breadcrumb) {
      return undefined;
    }
    if (
      workspaceShellRoute?.surfaceKey === 'brand-settings' &&
      selectedBrand?.label
    ) {
      return {
        ...breadcrumb,
        parentLabel: selectedBrand.label,
      };
    }
    if (workspaceShellRoute?.surfaceKey === 'organization-settings') {
      const nestedOrg = brands
        .map((brand) => brand.organization)
        .find((organization) => {
          if (!organization || typeof organization !== 'object') {
            return false;
          }
          const record = organization as {
            id?: string;
            label?: string;
            slug?: string;
          };
          if (organizationId && record.id === organizationId) {
            return true;
          }
          if (orgSlug && record.slug === orgSlug) {
            return true;
          }
          return Boolean(record.label);
        }) as { label?: string; slug?: string } | undefined;

      const organizationLabel =
        nestedOrg?.label ||
        (orgSlug
          ? orgSlug
              .split('-')
              .filter(Boolean)
              .map(
                (part) =>
                  `${part.charAt(0).toUpperCase()}${part.slice(1).toLowerCase()}`,
              )
              .join(' ')
          : undefined);

      if (organizationLabel) {
        return {
          ...breadcrumb,
          parentLabel: organizationLabel,
        };
      }
    }
    if (workspaceShellRoute?.surfaceKey === 'agent-conversation') {
      const expectedAgentKey = resolveAgentBreadcrumbKey(rawPathname);
      if (expectedAgentKey && breadcrumbLeaf?.key === expectedAgentKey) {
        return {
          ...breadcrumb,
          leafLabel: breadcrumbLeaf.label,
        };
      }
    }
    const runId = extractRunId(rawPathname);
    if (runId && breadcrumbLeaf?.key === runId) {
      return {
        ...breadcrumb,
        leafLabel: truncateBreadcrumbLabel(breadcrumbLeaf.label),
      };
    }
    return breadcrumb;
  }, [
    breadcrumbLeaf,
    brands,
    organizationId,
    orgSlug,
    rawPathname,
    selectedBrand?.label,
    workspaceShellRoute,
  ]);

  // Provided above AppLayout on purpose: the inspector rail and the context
  // sidebar live inside the workspace shell (AppLayout's child) but their
  // toggle renders in the topbar (AppLayout's sibling prop), so the shared
  // state has to sit above both.
  const mainLayout = (
    <AgentDockProvider>
      <ContextSidebarProvider>
        <IngredientSidebar />
        <AppLayout
          bannerComponent={shellBanner}
          breadcrumb={layoutBreadcrumb}
          brandSlug={brandSlug}
          currentApp={currentApp}
          menuComponent={menuComponent}
          hasShellChrome
          topbarComponent={topbarComponent}
          menuItems={navigationMenuItems}
          orgSlug={orgSlug}
          sidebarHeader={
            isAdminRoute ? null : (
              <SidebarScopeSwitchers brandSlug={brandSlug} orgSlug={orgSlug} />
            )
          }
          isWorkspaceShell={isWorkspaceShellMounted}
          // Pages in the workspace shell scroll inside it. Lock the frame to
          // the screen so a banner or the page header cannot push the bottom
          // of the page below it.
          lockViewportHeight={isUniversalWorkspaceShell}
        >
          {/* The shell is the body of a frame that is already there, so a route
          it does not know still renders — it just renders without the
          inspector rail rather than without an application around it. */}
          {isUniversalWorkspaceShell ? (
            agentApiService ? (
              <LazyUniversalWorkspaceShell agentApiService={agentApiService}>
                {brandSlug &&
                isBrandScopeResolved &&
                !brands.some((brand) => brand.slug === brandSlug) ? (
                  <div className="p-6">{translate('brandUnavailable')}</div>
                ) : (
                  children
                )}
              </LazyUniversalWorkspaceShell>
            ) : null
          ) : brandSlug &&
            isBrandScopeResolved &&
            !brands.some((brand) => brand.slug === brandSlug) ? (
            <div className="p-6">{translate('brandUnavailable')}</div>
          ) : (
            children
          )}
        </AppLayout>
      </ContextSidebarProvider>
    </AgentDockProvider>
  );
  // Permanent frame, permanent boundary: a render failure anywhere under it is
  // contained the same way on every route, not only where the shell booted.
  const guardedMainLayout = (
    <ErrorBoundary
      presentation="inline"
      onError={(error) => {
        captureWorkspaceShellError('render', 'render_failed');
        logger.error('Protected shell render failed', {
          error,
          reportToSentry: true,
        });
      }}
    >
      <AgentThreadDirectoryProvider agentApiService={agentApiService}>
        {mainLayout}
      </AgentThreadDirectoryProvider>
    </ErrorBoundary>
  );

  return (
    <>
      <AnalyticsOrganizationSync />
      <AgentPageContextBridge rawPathname={rawPathname} role={role} />
      {workspaceShellRoute?.surfaceKey === 'agent-conversation' ? (
        <AgentThreadBreadcrumbBridge rawPathname={rawPathname} />
      ) : null}
      {!isEditorCanvasRoute ? (
        <StreakNotificationsBridge initialStreak={initialBootstrap?.streak} />
      ) : null}
      <CommandPaletteProvider>
        {/* Admin is an isolated control plane and intentionally has no Agent
          thread commands. */}
        {isAdminRoute ? null : (
          <AgentThreadCommandsBridge onNavigate={handleNavigate} />
        )}
        <CommandPaletteInitializer />
        <SettingsCommandsBridge currentApp={currentApp} />
        <PageCommandsBridge>{guardedMainLayout}</PageCommandsBridge>
        <GlobalTaskComposer />
        <LazyConnectorsModal />
        <LazySettingsModal />
        <LazyAgentResultModal />
        <LazyConnectAccountDialogHost />
        <LazyCommandPalette />
      </CommandPaletteProvider>
    </>
  );
}

interface AppProtectedLayoutProps extends LayoutProps {
  initialBootstrap?: ProtectedBootstrapData | null;
}

function AppProtectedLayoutContent({
  children,
  initialBootstrap,
}: AppProtectedLayoutProps) {
  const rawPathname = usePathname();
  const pathname = useMemo(
    () => normalizeProtectedPathname(rawPathname),
    [rawPathname],
  );
  const isEditorCanvasRoute = isProtectedEditorCanvasRoute(pathname);
  const isWorkspaceRoute = isProtectedWorkspaceRoute(pathname);
  const translatePending = useTranslations('pages.organizationRouting.pending');
  const translateSessionFailure = useTranslations(
    'pages.organizationRouting.sessionFailure',
  );

  return (
    <WorkspaceNavPanelProvider>
      <ProtectedProviders
        authPendingFallback={
          <WorkspaceFrameSkeleton label={translatePending('loading')} />
        }
        authFailureFallback={(retry) => (
          <main className="flex min-h-dvh w-full items-center justify-center bg-background px-4 py-10 sm:px-6">
            <ErrorFallback
              title={translateSessionFailure('title')}
              description={translateSessionFailure('description')}
              resetErrorBoundary={retry}
              data-testid="session-token-failure"
            />
          </main>
        )}
        renderModal={renderAppGlobalModal}
        includeAssetSelectionProvider={!isEditorCanvasRoute}
        includeApiStatusCheck={false}
        includeElementsProvider={!isEditorCanvasRoute && !isWorkspaceRoute}
        initialBootstrap={initialBootstrap}
        includePromptBarProvider={!isEditorCanvasRoute && !isWorkspaceRoute}
      >
        <InstalledAppsProvider>
          <RailPreferencesProvider>
            <BreadcrumbLeafProvider>
              <AppLayoutWithDynamicMenu initialBootstrap={initialBootstrap}>
                <OnboardingGuard>
                  <AssetGateGuard>{children}</AssetGateGuard>
                </OnboardingGuard>
              </AppLayoutWithDynamicMenu>
            </BreadcrumbLeafProvider>
          </RailPreferencesProvider>
        </InstalledAppsProvider>
      </ProtectedProviders>
    </WorkspaceNavPanelProvider>
  );
}

export default function AppProtectedLayout(
  props: Parameters<typeof AppProtectedLayoutContent>[0],
) {
  const translatePending = useTranslations('pages.organizationRouting.pending');

  // The loading frame, not a blank page, if the shell suspends on first mount
  // (a lazy chunk still downloading right after the organization confirms).
  return (
    <Suspense
      fallback={<WorkspaceFrameSkeleton label={translatePending('loading')} />}
    >
      <AppProtectedLayoutContent {...props} />
    </Suspense>
  );
}
