'use client';

import { useAgentChatStore } from '@genfeedai/agent';
import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { getBrandEntityId } from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
import { useOptionalUser } from '@genfeedai/contexts/user/user-context/user-context';
import { PlatformRole } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createBrandAppRoute,
  createOrganizationAppRoute,
} from '@genfeedai/contracts/constants';
import type {
  AppRailItemConfig,
  AppRailNavigationItem,
  AppRailNavigationVia,
} from '@genfeedai/contracts/interfaces/ui/app-rail.interface';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type MouseEvent, Suspense, useState } from 'react';
import { extractAgentConversationId } from '@/components/layouts/protected/app-protected-layout.breadcrumb';
import SidebarSearchTrigger from '@/components/menus/sidebar-search-trigger/SidebarSearchTrigger';
import {
  ADMIN_RAIL_APP,
  ADMIN_RAIL_BACK_APP,
  ADMIN_RAIL_CATEGORIES,
  APPROVALS_SIDEBAR_PAGE,
  getActiveAppId,
  getAppRailHref,
  isAppRailItemLocked,
} from '@/components/shell/app-rail/app-rail.registry';
import RailAccount from '@/components/shell/app-rail/RailAccount';
import AppSidebarCommands from '@/components/shell/app-sidebar/AppSidebarCommands';
import AppSidebarCustomize from '@/components/shell/app-sidebar/AppSidebarCustomize';
import AppSidebarFrame from '@/components/shell/app-sidebar/AppSidebarFrame';
import AppSidebarMore from '@/components/shell/app-sidebar/AppSidebarMore';
import AssistantIcon from '@/components/shell/app-sidebar/AssistantIcon';
import { SidebarCloseContext } from '@/components/shell/app-sidebar/sidebar-close.context';
import {
  setSidebarPageKept,
  setSidebarPageOrder,
  useSidebarKeptPages,
  useSidebarPageOrder,
} from '@/components/shell/app-sidebar/sidebar-pages.store';
import { useSidebarBootRecord } from '@/components/shell/app-sidebar/use-sidebar-boot-record';
import {
  clearUnseenGenerations,
  useUnseenGenerationCount,
} from '@/components/shell/generation-unseen.store';
import { resolveShellScope } from '@/components/shell/shell-scope';
import { useApprovalsCount } from '@/components/shell/use-approvals-count';
import { useAvailableRailApps } from '@/components/shell/use-available-rail-apps';
import { useMessagesUnreadCount } from '@/components/shell/use-messages-unread-count';
import { useAgentThreadDirectory } from '@/components/workspace-shell/agent-thread-directory.provider';
import DirectoryThreadsPanel from '@/components/workspace-shell/DirectoryThreadsPanel';
import { useWorkspaceInboxCount } from '@/hooks/data/tasks/use-workspace-inbox-count';
import { useKeepRoutesPrefetched } from '@/hooks/navigation/use-keep-routes-prefetched/use-keep-routes-prefetched';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
import { useIsDesktopNavigation } from '@/hooks/ui/use-is-desktop-navigation/use-is-desktop-navigation';
import { captureAppRailNavigation } from '@/lib/analytics/app-rail-analytics';
import { getDesktopBridge } from '@/lib/desktop/runtime';
import {
  appendSearchParamsToHref,
  normalizeProtectedPathname,
  pickOperatorTaskContextSearchParams,
} from '@/lib/navigation/operator-shell';
import { resolveWorkspaceSurfaceLaunch } from '@/lib/workspace-shell/workspace-surface-launcher';
import type {
  AccountAdminLink,
  AppProtectedSidebarProps,
  AppSidebarBadge,
  AppSidebarMorePage,
  AppSidebarPage,
} from '@/props/ui/app-sidebar.props';

const AGENT_APP_ID = 'agent';
const CALENDAR_APP_ID = 'publishing';
const LIBRARY_APP_ID = 'library';
const MESSAGES_APP_ID = 'messages';

/** The pages that come first until the person reorders them. */
const LEADING_APP_IDS = [
  APPROVALS_SIDEBAR_PAGE.id,
  LIBRARY_APP_ID,
  CALENDAR_APP_ID,
  'analytics',
];

/** Approvals belongs to Publishing, and is there when Publishing is. */
function withApprovals(
  apps: readonly AppRailItemConfig[],
): readonly AppRailItemConfig[] {
  return apps.some((app) => app.id === CALENDAR_APP_ID)
    ? [APPROVALS_SIDEBAR_PAGE, ...apps]
    : apps;
}

/**
 * The person's order, then the leading pages, then the registry's order. An
 * order saved before Approvals had a row does not push it down the list.
 */
function toSidebarPages(
  apps: readonly AppRailItemConfig[],
  pageOrder: readonly string[],
): AppRailItemConfig[] {
  const order = [
    ...new Set([
      ...(pageOrder.includes(APPROVALS_SIDEBAR_PAGE.id)
        ? []
        : [APPROVALS_SIDEBAR_PAGE.id]),
      ...pageOrder,
      ...LEADING_APP_IDS,
    ]),
  ];
  const getRank = (appId: string) => {
    const rank = order.indexOf(appId);
    return rank === -1 ? order.length : rank;
  };
  return apps
    .filter((app) => app.id !== AGENT_APP_ID)
    .toSorted((a, b) => getRank(a.id) - getRank(b.id));
}

function AppProtectedSidebarContent({
  brandSlug,
  isAdminRoute,
  moduleMenu,
  onClose,
  onCloseDrawer,
  orgSlug,
}: AppProtectedSidebarProps) {
  const translate = useTranslations('common.appSidebar');
  const translateRail = useTranslations('common.appRail');
  const translateMessages = useTranslations('common.messages');
  const translateSidebar = useTranslations('common.sidebar');
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const isDesktop = useIsDesktopClient();

  const { brandId, brands, selectedBrand } = useBrand();
  const { isAssetGateLocked, isSuperAdmin } = useAccessState();
  const hasPlatformRole =
    useOptionalUser()?.currentUser?.platformRole === PlatformRole.SUPERADMIN;
  // The API judges super-admin power on the caller's address, which the desktop
  // app hides, so there Admin opens in the system browser.
  const isAdminInBrowser = isDesktop && hasPlatformRole && !isSuperAdmin;
  const {
    activeHref,
    brandSlug: resolvedBrandSlug,
    orgSlug: resolvedOrgSlug,
  } = useOrgUrl();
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

  const { apps, possibleApps } = useAvailableRailApps();
  const pageApps = withApprovals(apps);
  const possiblePageApps = withApprovals(possibleApps);
  // Its pages answer 404 while the module is off, except to a super admin.
  const isAgentAvailable =
    isSuperAdmin || apps.some((app) => app.id === AGENT_APP_ID);
  const keptPages = useSidebarKeptPages();
  const pageOrder = useSidebarPageOrder();
  const [isCustomizing, setIsCustomizing] = useState(false);
  const workspaceCount = useWorkspaceInboxCount();
  const unseenGenerations = useUnseenGenerationCount();
  const libraryCount = pathname?.includes(APP_ROUTES.LIBRARY.ASSETS)
    ? 0
    : unseenGenerations;
  // Until the brand in the URL has loaded the scope is unknown; the org-wide
  // count would show a wrong number first.
  const routeBrand = effectiveBrandSlug
    ? brands.find((brand) => brand.slug === effectiveBrandSlug)
    : undefined;
  const messagesUnreadCount = useMessagesUnreadCount(
    routeBrand ? getBrandEntityId(routeBrand) || undefined : undefined,
    !effectiveBrandSlug || Boolean(routeBrand),
  );

  const approvalsCount = useApprovalsCount(
    routeBrand ? getBrandEntityId(routeBrand) || undefined : undefined,
    pageApps.length > apps.length &&
      (!effectiveBrandSlug || Boolean(routeBrand)),
  );

  const threads = useAgentChatStore((state) => state.threads);
  const { agentApiService, buildThreadHref, resolution } =
    useAgentThreadDirectory();

  const activeAppId = getActiveAppId(pageApps, pathname) ?? null;
  // A page that may still turn out to be there holds its place, so the rows
  // under it do not move once it is known.
  const possibleActiveAppId = getActiveAppId(possiblePageApps, pathname);
  // A page's own menu takes the place of the main menu until the person goes
  // back to it, and again once they open a page.
  const sectionKey = possibleActiveAppId ?? pathname;
  const [isMainMenuShownOver, setIsMainMenuShownOver] = useState(false);
  useResetOnChange([sectionKey], () => setIsMainMenuShownOver(false));
  // Approvals is a row of the main menu, so that menu stays while it is open.
  const isModuleMenuShown =
    Boolean(moduleMenu) &&
    (isAdminRoute ||
      (possibleActiveAppId !== APPROVALS_SIDEBAR_PAGE.id &&
        !isMainMenuShownOver));

  const assistantHref = activeHref(APP_ROUTES.AGENT.ROOT);
  const newThreadHref = activeHref(APP_ROUTES.AGENT.NEW);
  useKeepRoutesPrefetched([assistantHref, newThreadHref]);

  const surface = useIsDesktopNavigation() ? 'desktop' : 'drawer';
  const showAdmin = isSuperAdmin || isAdminInBrowser;
  useSidebarBootRecord({
    brandAwareSlug: brandAwareAppSlug,
    brandSlug: effectiveBrandSlug,
    isAdminRoute,
    organizationSlug: effectiveOrgSlug,
    showAdmin,
  });

  if (!effectiveOrgSlug) {
    return null;
  }

  const currentSearch = new URLSearchParams(searchParams.toString());
  const currentHref = appendSearchParamsToHref(pathname, currentSearch);
  const preservedSearch =
    pickOperatorTaskContextSearchParams(currentSearch).toString() || undefined;

  const resolveHref = (app: AppRailItemConfig): string => {
    const scope = {
      brandAwareSlug: brandAwareAppSlug,
      brandSlug: effectiveBrandSlug,
      orgSlug: effectiveOrgSlug,
      preservedSearch,
    };
    const destinationHref =
      app.id === CALENDAR_APP_ID
        ? appendSearchParamsToHref(
            effectiveBrandSlug
              ? createBrandAppRoute(
                  effectiveOrgSlug,
                  effectiveBrandSlug,
                  APP_ROUTES.PUBLISHING.CALENDAR,
                )
              : createOrganizationAppRoute(
                  effectiveOrgSlug,
                  APP_ROUTES.PUBLISHING.CALENDAR,
                ),
            new URLSearchParams(preservedSearch),
          )
        : getAppRailHref(app, scope);
    const launch = resolveWorkspaceSurfaceLaunch({
      currentHref,
      destinationHref,
      threadId: searchParams.get('thread'),
    });
    // A destination the shell registry does not know keeps its own link.
    return launch.registryKey === null ? destinationHref : launch.href;
  };

  const badges: Record<string, AppSidebarBadge> = {
    [APPROVALS_SIDEBAR_PAGE.id]: {
      count: approvalsCount,
      label: translate('approvalsBadge', { count: approvalsCount }),
    },
    [LIBRARY_APP_ID]: {
      count: libraryCount,
      kind: 'dot',
      label: translateRail('libraryBadge', { count: libraryCount }),
    },
    [MESSAGES_APP_ID]: {
      count: messagesUnreadCount,
      label: translateMessages('unreadBadge', { count: messagesUnreadCount }),
    },
    workspace: {
      count: workspaceCount,
      kind: 'dot',
      label: translateRail('workspaceBadge', { count: workspaceCount }),
    },
  };

  const toPage = (
    app: AppRailItemConfig,
    isActive: boolean,
  ): AppSidebarPage => {
    const label =
      app.id === CALENDAR_APP_ID
        ? translate('calendar')
        : translateRail(app.label);
    return {
      badge: badges[app.id],
      href: resolveHref(app),
      icon: app.icon,
      id: app.id,
      isActive,
      label,
      lockedLabel: isAppRailItemLocked(app, isAssetGateLocked)
        ? translateRail('locked', { app: label })
        : undefined,
      onOpen: () => {
        setIsMainMenuShownOver(false);
        if (app.id === LIBRARY_APP_ID) clearUnseenGenerations();
        captureAppRailNavigation({
          from_app: activeAppId,
          surface,
          to_app: app.id,
          via: 'click',
        });
      },
    };
  };

  const allPages: AppSidebarMorePage[] = toSidebarPages(
    pageApps,
    pageOrder,
  ).map((app) => ({
    ...toPage(app, app.id === activeAppId),
    isKept: keptPages[app.id] ?? false,
  }));

  // Only what the person keeps. Opening another page marks More instead of
  // adding a row, so the rows never change by themselves.
  const sidebarPages = toSidebarPages(possiblePageApps, pageOrder)
    .filter((app) => keptPages[app.id])
    .map(
      (app) =>
        allPages.find(({ id }) => id === app.id) ?? {
          id: app.id,
          isPending: true as const,
        },
    );

  const adminLink: AccountAdminLink | undefined = showAdmin
    ? {
        href: resolveHref(ADMIN_RAIL_APP),
        label: translateRail(ADMIN_RAIL_APP.label),
        onOpen: (event) => {
          if (!isAdminInBrowser) return;
          event.preventDefault();
          void getDesktopBridge()?.app.openExternalPath(
            resolveHref(ADMIN_RAIL_APP),
          );
        },
      }
    : undefined;

  // The drawer closes once a link in it is followed. Messages is the
  // exception: its conversations are the next thing to pick, and they are here.
  const closeDrawerOnNavigation = (event: MouseEvent<HTMLElement>) => {
    if (!onClose || !(event.target instanceof Element)) return;
    const link = event.target.closest('a[href]');
    if (!link) return;
    const messagesHref = allPages.find(
      (page) => page.id === MESSAGES_APP_ID,
    )?.href;
    if (link.getAttribute('href') !== messagesHref) onClose();
  };

  // "Go to Library" in Search, and the number shortcuts.
  const commandApps = isAdminRoute
    ? [ADMIN_RAIL_BACK_APP, ...ADMIN_RAIL_CATEGORIES]
    : [...apps, ...(showAdmin ? [ADMIN_RAIL_APP] : [])];
  const openFromCommand = (
    { app, href }: AppRailNavigationItem,
    via: AppRailNavigationVia,
  ) => {
    setIsMainMenuShownOver(false);
    if (app.id === LIBRARY_APP_ID) clearUnseenGenerations();
    captureAppRailNavigation({
      from_app: activeAppId,
      surface,
      to_app: app.id,
      via,
    });
    onCloseDrawer?.();
    if (app.id === ADMIN_RAIL_APP.id && isAdminInBrowser) {
      void getDesktopBridge()?.app.openExternalPath(href);
      return;
    }
    router.push(href);
  };
  const commands = onClose ? null : (
    <AppSidebarCommands
      items={commandApps.map((app) => {
        const { href, label, lockedLabel } = toPage(app, false);
        return {
          app,
          description: translateRail(app.description),
          href,
          isLocked: lockedLabel !== undefined,
          label,
        };
      })}
      navigate={openFromCommand}
      surface={surface}
    />
  );

  const footer = <RailAccount admin={adminLink} orientation="row" />;
  const search = onClose ? (
    <SidebarSearchTrigger label={translateSidebar('search')} />
  ) : undefined;

  // The page's own menu, without the header that named it beside the rail.
  const embeddedMenu = (
    <div className="flex min-h-0 flex-1 flex-col [&_[data-testid=sidebar-header-shell]]:hidden">
      {moduleMenu}
    </div>
  );

  if (isAdminRoute) {
    const activeCategoryId = getActiveAppId(ADMIN_RAIL_CATEGORIES, pathname);
    return (
      <div className="contents" onClickCapture={closeDrawerOnNavigation}>
        {commands}
        <AppSidebarFrame
          footer={footer}
          label={translate('navigation')}
          pages={[
            toPage(ADMIN_RAIL_BACK_APP, false),
            ...ADMIN_RAIL_CATEGORIES.map((category) =>
              toPage(category, category.id === activeCategoryId),
            ),
          ]}
          search={search}
        >
          {embeddedMenu}
        </AppSidebarFrame>
      </div>
    );
  }

  const agentPath = normalizeProtectedPathname(pathname);
  // The home of the app: always first, and not one of the pages to arrange.
  const assistantPages: AppSidebarPage[] = isAgentAvailable
    ? [
        {
          href: assistantHref,
          icon: AssistantIcon,
          id: 'assistant',
          isActive: agentPath === APP_ROUTES.AGENT.ROOT,
          isFixed: true,
          label: translate('assistant'),
          onOpen: () =>
            captureAppRailNavigation({
              from_app: activeAppId,
              surface,
              to_app: AGENT_APP_ID,
              via: 'click',
            }),
        },
      ]
    : [];

  return (
    <div className="contents" onClickCapture={closeDrawerOnNavigation}>
      {commands}
      <AppSidebarFrame
        back={
          isModuleMenuShown
            ? {
                label: translate('back'),
                onOpen: () => setIsMainMenuShownOver(true),
              }
            : undefined
        }
        customize={
          isCustomizing ? (
            <AppSidebarCustomize
              onDone={() => setIsCustomizing(false)}
              onKeepChange={setSidebarPageKept}
              onOrderChange={setSidebarPageOrder}
              pages={allPages}
            />
          ) : undefined
        }
        footer={footer}
        label={translate('navigation')}
        more={
          <AppSidebarMore
            onCustomize={() => setIsCustomizing(true)}
            onKeepChange={setSidebarPageKept}
            pages={allPages}
          />
        }
        onUnpinPage={(pageId) => setSidebarPageKept(pageId, false)}
        pages={[...assistantPages, ...sidebarPages]}
        search={search}
      >
        {isModuleMenuShown ? (
          embeddedMenu
        ) : agentApiService ? (
          <DirectoryThreadsPanel
            apiService={agentApiService}
            brandId={brandId || null}
            getThreadHref={buildThreadHref}
            isNewThreadOpen={agentPath === APP_ROUTES.AGENT.NEW}
            newThreadHref={isAgentAvailable ? newThreadHref : undefined}
            onReopenThread={resolution.reopenThread}
            onResolveThread={resolution.resolveThread}
            openThreadId={extractAgentConversationId(pathname)}
            pendingThreadIds={resolution.pendingThreadIds}
            threads={threads}
          />
        ) : null}
      </AppSidebarFrame>
    </div>
  );
}

/** The signed-in sidebar: the whole app's navigation, on every route. */
export default function AppProtectedSidebar(props: AppProtectedSidebarProps) {
  return (
    <Suspense fallback={null}>
      <SidebarCloseContext.Provider value={props.onClose}>
        <AppProtectedSidebarContent {...props} />
      </SidebarCloseContext.Provider>
    </Suspense>
  );
}
