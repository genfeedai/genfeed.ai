import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  AgentApiService,
  useAgentChatStore,
  useAgentPageContext,
} from '@genfeedai/agent';
import { isDesktopClient } from '@genfeedai/config/deployment';
import {
  hasOrganizationBillingHint,
  shouldShowCreditsNav,
} from '@genfeedai/config/license';
import {
  APP_ROUTE_PREFIXES,
  APP_ROUTES,
  isReleaseItemVisible,
  resolveOrganizationModulePreferences,
} from '@genfeedai/contracts/constants';
import type { AppContext } from '@genfeedai/contracts/interfaces';
import type { MenuItemConfig } from '@genfeedai/contracts/interfaces/ui/menu-config.interface';
import { useRouteParams } from '@genfeedai/hooks/navigation/use-route-params';
import { getDesktopCreditsVisibility } from '@genfeedai/services/core/desktop-runtime.service';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { ProtectedBootstrapData } from '@props/layout/protected-bootstrap.props';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  ADMIN_RAIL_CATEGORIES,
  getActiveAppId,
  isAppRailPathEnabled,
} from '@/components/shell/app-rail/app-rail.registry';
import { useHasAppsBeyondDashboard } from '@/components/shell/use-available-rail-apps';
import {
  ADMIN_MENU_ITEMS,
  withCollapsibleAdminGroups,
} from '@/config/admin-menu-items.config';
import { getAnalyticsMenuItemsForScope } from '@/config/analytics-menu-items.config';
import { AUTOMATION_MENU_ITEMS } from '@/config/automation-menu-items.config';
import { CONNECTORS_MENU_ITEMS } from '@/config/connectors-menu-items.config';
import { DISCOVERY_MENU_ITEMS } from '@/config/discovery-menu-items.config';
import { LIBRARY_MENU_ITEMS } from '@/config/library-menu-items.config';
import {
  APP_MENU_ITEMS,
  getAppSecondaryMenuItems,
  PUBLISHING_INSERT_AFTER_LABEL,
} from '@/config/menu-items.config';
import { translateMenuItems } from '@/config/menu-labels';
import { MESSAGES_MENU_ITEMS } from '@/config/messages-menu-items.config';
import { ORG_MENU_ITEMS } from '@/config/org-menu-items.config';
import { PUBLISHING_MENU_ITEMS } from '@/config/publishing-menu-items.config';
import {
  buildSettingsMenuItems,
  type SettingsScope,
} from '@/config/settings-menu-items.config';
import {
  getStudioAppForPath,
  STUDIO_APP_MENU_ITEMS,
} from '@/config/studio-menu-items.config';
import { useUserRole } from '@/hooks/auth/use-user-role';
import { useFeatureFlagContext } from '@/hooks/feature-flags/provider';
import { useDesktopRuntimeContext } from '@/hooks/ui/use-desktop-runtime-context/use-desktop-runtime-context';
import { useMenuItems } from '@/hooks/ui/use-menu-items';
import { useOptionalAuth } from '@/hooks/useOptionalAuth';
import {
  normalizeProtectedPathname,
  pickOperatorTaskContextSearchParams,
  withTaskContextHref,
} from '@/lib/navigation/operator-shell';
import { resolveWorkspaceShellRoute } from '@/lib/workspace-shell/workspace-shell-registry';

import {
  isPersonalSettingsPage as computeIsPersonalSettingsPage,
  resolveSettingsScope,
} from './app-protected-layout.settings-scope';
import {
  isProtectedConversationRoute,
  isProtectedEditorCanvasRoute,
  isProtectedWorkspaceRoute,
} from './protected-route-kind';
import { usePageHelp } from './use-page-help';
import { useOpenTaskComposer } from './useOpenTaskComposer';

export function useAppProtectedLayout(
  initialBootstrap?: ProtectedBootstrapData | null,
) {
  const runtime = useDesktopRuntimeContext();
  const isSubscriptionAvailable =
    runtime.status === 'web' || runtime.status === 'ready';
  const showCredits = shouldShowCreditsNav(
    getDesktopCreditsVisibility(runtime),
  );
  const rawPathname = usePathname();
  const routeParams = useRouteParams<{
    brandSlug?: string;
    orgSlug?: string;
  }>();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString();

  const pathname = useMemo(
    () => normalizeProtectedPathname(rawPathname),
    [rawPathname],
  );

  const isAgentRoute = isProtectedConversationRoute(pathname);
  const isConversationRoute = isAgentRoute;
  const isAdminRoute =
    pathname === APP_ROUTES.ADMIN.ROOT ||
    pathname.startsWith(`${APP_ROUTE_PREFIXES.ADMIN}/`);
  const isDiscoveryRoute =
    pathname === APP_ROUTES.DISCOVERY.ROOT ||
    pathname.startsWith(`${APP_ROUTES.DISCOVERY.ROOT}/`);
  const isLibraryRoute = pathname.startsWith(APP_ROUTE_PREFIXES.LIBRARY);
  const isMessagesRoute = pathname.startsWith(APP_ROUTE_PREFIXES.MESSAGES);
  const isMessagesInboxRoute = pathname === APP_ROUTES.MESSAGES.ROOT;
  // Studio tools are separate apps: `/<tool>` belongs to that tool.
  const studioApp = getStudioAppForPath(pathname);
  const isStudioRoute = studioApp !== undefined;
  const isPublishingRoute = pathname.startsWith(APP_ROUTE_PREFIXES.PUBLISHING);
  const isSettingsRoute = pathname.startsWith(APP_ROUTE_PREFIXES.SETTINGS);
  const isEditorCanvasRoute = isProtectedEditorCanvasRoute(pathname);
  const isAutomationRoute = pathname.startsWith(APP_ROUTE_PREFIXES.AUTOMATION);
  const isAnalyticsRoute = pathname.startsWith(APP_ROUTE_PREFIXES.ANALYTICS);
  const isConnectorsRoute =
    pathname === APP_ROUTES.CONNECTORS.ROOT ||
    pathname.startsWith(`${APP_ROUTES.CONNECTORS.ROOT}/`);
  // Org shell only for leftover org destinations (Connect, etc.). Module
  // routes under `/:org/~/workspace|publishing|turbo|…` keep their own app
  // sidebars — otherwise Workspace/Publishing steal the Organization menu.
  const isOrgRoute = (() => {
    const parts = rawPathname.split('/').filter(Boolean);
    return (
      parts[1] === '~' &&
      !pathname.startsWith(APP_ROUTE_PREFIXES.SETTINGS) &&
      !pathname.startsWith(APP_ROUTE_PREFIXES.WORKSPACE) &&
      !pathname.startsWith(APP_ROUTE_PREFIXES.OVERVIEW) &&
      !isConversationRoute &&
      !isConnectorsRoute &&
      !isPublishingRoute &&
      !isAnalyticsRoute &&
      !isStudioRoute &&
      !isLibraryRoute &&
      !isDiscoveryRoute &&
      !isAutomationRoute &&
      !isMessagesRoute
    );
  })();
  const workspaceShellRoute = useMemo(
    () => resolveWorkspaceShellRoute(rawPathname),
    [rawPathname],
  );
  const isUniversalWorkspaceShell =
    Boolean(workspaceShellRoute) && !isAdminRoute;

  const currentApp: AppContext = studioApp
    ? studioApp
    : isLibraryRoute
      ? 'library'
      : isDiscoveryRoute
        ? 'discovery'
        : isPublishingRoute
          ? 'publishing'
          : isAutomationRoute
            ? 'automation'
            : isAnalyticsRoute
              ? 'analytics'
              : isMessagesRoute
                ? 'messages'
                : isAgentRoute
                  ? 'agent'
                  : 'workspace';

  const shouldInitAgentApiService =
    isConversationRoute || isUniversalWorkspaceShell;

  const { push, refresh } = useRouter();
  const openTaskComposer = useOpenTaskComposer();
  const { getToken, isLoaded: isAuthLoaded, isSignedIn } = useOptionalAuth();
  // Refresh server components only on a real sign-in: a loaded signed-out
  // session that becomes signed in. The server already rendered this route with
  // the session cookie, so auth resolving on a cold load must not refetch it.
  const prevIsSignedInRef = useRef<boolean | null>(null);
  // use-effect-audit: ignore refreshes the router when the auth session signs in
  useEffect(() => {
    if (!isAuthLoaded) {
      return;
    }
    const signedIn = isSignedIn ?? false;
    if (signedIn && prevIsSignedInRef.current === false) {
      refresh();
    }
    prevIsSignedInRef.current = signedIn;
  }, [isAuthLoaded, isSignedIn, refresh]);

  const taskContextSearchParams = useMemo(
    () =>
      pickOperatorTaskContextSearchParams(
        new URLSearchParams(searchParamsString),
      ),
    [searchParamsString],
  );

  const getTokenRef = useRef(getToken);
  // use-effect-audit: ignore keeps refs to the latest callbacks and values
  useEffect(() => {
    getTokenRef.current = getToken;
  }, [getToken]);

  const dynamicMenuItems = useMenuItems({
    insertAfterLabel: PUBLISHING_INSERT_AFTER_LABEL,
    items: APP_MENU_ITEMS,
  });
  const { orgSlug, brandSlug } = useOrgUrl();

  const agentApiService = useMemo(() => {
    if (!shouldInitAgentApiService || !isAuthLoaded || !isSignedIn) {
      return null;
    }

    return new AgentApiService({
      baseUrl: process.env.NEXT_PUBLIC_API_ENDPOINT ?? '',
      getToken: async (options) =>
        resolveAuthToken(getTokenRef.current, options),
    });
  }, [isAuthLoaded, isSignedIn, shouldInitAgentApiService]);

  const menuItems = useMemo(
    () =>
      dynamicMenuItems.map(
        (item): MenuItemConfig => ({
          ...item,
          href: withTaskContextHref(item.href, taskContextSearchParams),
        }),
      ),
    [dynamicMenuItems, taskContextSearchParams],
  );

  const secondaryMenuItems = useMemo(
    () =>
      getAppSecondaryMenuItems(brandSlug).map(
        (item): MenuItemConfig => ({
          ...item,
          href: withTaskContextHref(item.href, taskContextSearchParams),
        }),
      ),
    [brandSlug, taskContextSearchParams],
  );

  const threads = useAgentChatStore((s) => s.threads);
  const activeThreadId = useAgentChatStore((s) => s.activeThreadId);

  const contextRole = useUserRole();
  const bootstrapRole = initialBootstrap?.accessState?.memberRole;
  const role = bootstrapRole !== undefined ? bootstrapRole : contextRole;

  // Sync route context (and route help copy) into the agent store
  const pageHelp = usePageHelp(rawPathname);
  useAgentPageContext(role ?? undefined, pageHelp);

  const handleNavigate = useCallback(
    (path: string) => {
      push(path);
    },
    [push],
  );

  // use-effect-audit: ignore subscribes to browser events
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === 'n'
      ) {
        event.preventDefault();
        openTaskComposer();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [openTaskComposer]);

  // Studio surfaces an operator switched off in Admin → Flags drop out of the
  // nav; idea batches enforce their own flag inside Batch.
  const { flags: platformFlags } = useFeatureFlagContext();
  const { settings: organizationSettings, settingsLoading } = useBrand();
  const modulePreferences = useMemo(
    () =>
      resolveOrganizationModulePreferences(
        settingsLoading ? null : organizationSettings,
        platformFlags,
      ),
    [organizationSettings, platformFlags, settingsLoading],
  );
  // Unreleased destinations stay hidden until the organization is known.
  const isReleased = useCallback(
    (item: MenuItemConfig) =>
      !item.releaseItemId ||
      isReleaseItemVisible(
        item.releaseItemId,
        settingsLoading ? null : organizationSettings,
        platformFlags,
      ),
    [organizationSettings, platformFlags, settingsLoading],
  );
  const studioMenuItems = useMemo(
    () =>
      (studioApp ? STUDIO_APP_MENU_ITEMS[studioApp] : [])
        .filter(
          (item) =>
            isAppRailPathEnabled(item.href, platformFlags) &&
            // Every module is a release item, so its nav waits for the
            // organization's preferences.
            (!item.organizationModule ||
              modulePreferences?.[item.organizationModule] === true),
        )
        .map(
          (item): MenuItemConfig => ({
            ...item,
            href: withTaskContextHref(item.href, taskContextSearchParams),
          }),
        ),
    [platformFlags, taskContextSearchParams, modulePreferences, studioApp],
  );

  const publishingMenuItems = useMemo(
    () =>
      PUBLISHING_MENU_ITEMS.filter(isReleased).map(
        (item): MenuItemConfig => ({
          ...item,
          href: withTaskContextHref(item.href, taskContextSearchParams),
        }),
      ),
    [isReleased, taskContextSearchParams],
  );

  const libraryMenuItems = useMemo(
    () =>
      LIBRARY_MENU_ITEMS.map(
        (item): MenuItemConfig => ({
          ...item,
          href: withTaskContextHref(item.href, taskContextSearchParams),
        }),
      ),
    [taskContextSearchParams],
  );

  const automationMenuItems = useMemo(
    () =>
      AUTOMATION_MENU_ITEMS.map(
        (item): MenuItemConfig => ({
          ...item,
          href: withTaskContextHref(item.href, taskContextSearchParams),
        }),
      ),
    [taskContextSearchParams],
  );

  const analyticsMenuItems = useMemo(
    () =>
      getAnalyticsMenuItemsForScope(brandSlug)
        .filter(isReleased)
        .map(
          (item): MenuItemConfig => ({
            ...item,
            href: withTaskContextHref(item.href, taskContextSearchParams),
          }),
        ),
    [brandSlug, isReleased, taskContextSearchParams],
  );

  const discoveryMenuItems = useMemo(
    () =>
      DISCOVERY_MENU_ITEMS.map(
        (item): MenuItemConfig => ({
          ...item,
          href: withTaskContextHref(item.href, taskContextSearchParams),
        }),
      ),
    [taskContextSearchParams],
  );

  const connectorsMenuItems = useMemo(
    () =>
      CONNECTORS_MENU_ITEMS.map(
        (item): MenuItemConfig => ({
          ...item,
          href: withTaskContextHref(item.href, taskContextSearchParams),
        }),
      ),
    [taskContextSearchParams],
  );

  const orgMenuItems = useMemo(
    () =>
      ORG_MENU_ITEMS.map(
        (item): MenuItemConfig => ({
          ...item,
          href: withTaskContextHref(item.href, taskContextSearchParams),
        }),
      ),
    [taskContextSearchParams],
  );

  // The settings sidebar is scope-specific: brand route → brand pages, org
  // route → org pages, otherwise personal pages. Scope is derived from the route
  // params (brandSlug/orgSlug), not selected-brand context.
  const settingsScope: SettingsScope = resolveSettingsScope(routeParams);
  // Personal-account settings PAGE (Personal/Notifications/Progress/Help/
  // About), flat or as an org-scoped copy — distinct from `settingsScope`
  // above, which stays ORGANIZATION for the org-scoped copy on purpose (it
  // drives the sidebar menu, not switcher visibility). See the helper's doc.
  const isPersonalSettingsPage = computeIsPersonalSettingsPage(rawPathname);

  const hasAppsBeyondDashboard = useHasAppsBeyondDashboard();
  const settingsMenuItems = useMemo(
    () =>
      buildSettingsMenuItems({
        scope: settingsScope,
        showCredits,
        isDesktop: isDesktopClient(),
        isEnterprise: hasOrganizationBillingHint(),
      })
        .filter(
          (item) =>
            isSubscriptionAvailable ||
            item.href !== APP_ROUTES.SETTINGS.SUBSCRIPTION,
        )
        .filter(
          (item) =>
            hasAppsBeyondDashboard || item.href !== APP_ROUTES.SETTINGS.MODULES,
        )
        .map(
          (item): MenuItemConfig => ({
            ...item,
            href: withTaskContextHref(item.href, taskContextSearchParams),
          }),
        ),
    [
      hasAppsBeyondDashboard,
      isSubscriptionAvailable,
      settingsScope,
      showCredits,
      taskContextSearchParams,
    ],
  );

  // The rail picks the admin category; the sidebar lists only its pages.
  const adminCategoryId = getActiveAppId(ADMIN_RAIL_CATEGORIES, pathname);
  const adminMenuItems = useMemo(
    () =>
      withCollapsibleAdminGroups(
        ADMIN_MENU_ITEMS.filter(
          (item) => !adminCategoryId || item.category === adminCategoryId,
        ),
      ).map(
        ({ category: _category, ...item }): MenuItemConfig => ({
          ...item,
          hrefScope: 'global',
          href: withTaskContextHref(item.href, taskContextSearchParams),
        }),
      ),
    [adminCategoryId, taskContextSearchParams],
  );

  const translateMenu = useTranslations('common.menu');
  const translatedMenus = useMemo(
    () => ({
      analyticsMenuItems: translateMenuItems(analyticsMenuItems, translateMenu),
      automationMenuItems: translateMenuItems(
        automationMenuItems,
        translateMenu,
      ),
      connectorsMenuItems: translateMenuItems(
        connectorsMenuItems,
        translateMenu,
      ),
      discoveryMenuItems: translateMenuItems(discoveryMenuItems, translateMenu),
      libraryMenuItems: translateMenuItems(libraryMenuItems, translateMenu),
      menuItems: translateMenuItems(menuItems, translateMenu),
      orgMenuItems: translateMenuItems(orgMenuItems, translateMenu),
      publishingMenuItems: translateMenuItems(
        publishingMenuItems,
        translateMenu,
      ),
      secondaryMenuItems: translateMenuItems(secondaryMenuItems, translateMenu),
      settingsMenuItems: translateMenuItems(settingsMenuItems, translateMenu),
      studioMenuItems: translateMenuItems(studioMenuItems, translateMenu),
    }),
    [
      analyticsMenuItems,
      automationMenuItems,
      connectorsMenuItems,
      discoveryMenuItems,
      libraryMenuItems,
      menuItems,
      orgMenuItems,
      publishingMenuItems,
      secondaryMenuItems,
      settingsMenuItems,
      studioMenuItems,
      translateMenu,
    ],
  );

  const isWorkspaceRoute = isProtectedWorkspaceRoute(pathname);

  const isDesktopShell = isDesktopClient();

  return {
    // route flags
    isAdminRoute,
    isAnalyticsRoute,
    isConnectorsRoute,
    isConversationRoute,
    isEditorCanvasRoute,
    isLibraryRoute,
    isMessagesRoute,
    isMessagesInboxRoute,
    isOrgRoute,
    isPublishingRoute,
    isDiscoveryRoute,
    isSettingsRoute,
    isStudioRoute,
    isAutomationRoute,
    isWorkspaceRoute,
    isUniversalWorkspaceShell,
    workspaceShellRoute,
    // app/org
    currentApp,
    orgSlug,
    brandSlug,
    settingsScope,
    isPersonalSettingsPage,
    // agent
    agentApiService,
    threads,
    activeThreadId,
    // menu items
    adminMenuItems,
    ...translatedMenus,
    messagesMenuItems: MESSAGES_MENU_ITEMS,
    // handlers
    handleNavigate,
    isDesktopShell,
    // bootstrap passthrough
    initialBootstrap,
  };
}
