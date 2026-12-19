'use client';

import { useAgentChatStore } from '@genfeedai/agent';
import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { getBrandEntityId } from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
import { useOptionalUser } from '@genfeedai/contexts/user/user-context/user-context';
import { ButtonSize, ButtonVariant, PlatformRole } from '@genfeedai/contracts';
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
import { Button } from '@ui/primitives/button';
import { ArrowLeft } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type MouseEvent, Suspense, useState } from 'react';
import { extractAgentConversationId } from '@/components/layouts/protected/app-protected-layout.breadcrumb';
import SidebarSearchTrigger from '@/components/menus/sidebar-search-trigger/SidebarSearchTrigger';
import {
  ADMIN_RAIL_APP,
  ADMIN_RAIL_BACK_APP,
  ADMIN_RAIL_CATEGORIES,
  getActiveAppId,
  getAppRailHref,
  isAppRailItemLocked,
} from '@/components/shell/app-rail/app-rail.registry';
import RailAccount from '@/components/shell/app-rail/RailAccount';
import AppSidebarCommands from '@/components/shell/app-sidebar/AppSidebarCommands';
import AppSidebarFrame from '@/components/shell/app-sidebar/AppSidebarFrame';
import AppSidebarMore from '@/components/shell/app-sidebar/AppSidebarMore';
import { SidebarCloseContext } from '@/components/shell/app-sidebar/sidebar-close.context';
import {
  setSidebarPageKept,
  useSidebarKeptPages,
} from '@/components/shell/app-sidebar/sidebar-pages.store';
import { useSidebarBootRecord } from '@/components/shell/app-sidebar/use-sidebar-boot-record';
import {
  clearUnseenGenerations,
  useUnseenGenerationCount,
} from '@/components/shell/generation-unseen.store';
import { resolveShellScope } from '@/components/shell/shell-scope';
import { useAvailableRailApps } from '@/components/shell/use-available-rail-apps';
import { useMessagesUnreadCount } from '@/components/shell/use-messages-unread-count';
import { useAgentThreadDirectory } from '@/components/workspace-shell/agent-thread-directory.provider';
import DirectoryThreadsPanel from '@/components/workspace-shell/DirectoryThreadsPanel';
import { useAgentThreadGroups } from '@/components/workspace-shell/use-agent-thread-groups';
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
  AppProtectedSidebarProps,
  AppSidebarBadge,
  AppSidebarMoreLink,
  AppSidebarMorePage,
  AppSidebarPage,
} from '@/props/ui/app-sidebar.props';

const AGENT_APP_ID = 'agent';
const CALENDAR_APP_ID = 'publishing';
const LIBRARY_APP_ID = 'library';
const MESSAGES_APP_ID = 'messages';

/** The pages that come first, in this order; the rest follow the registry. */
const LEADING_APP_IDS = [LIBRARY_APP_ID, CALENDAR_APP_ID, 'analytics'];

function getPageRank(appId: string): number {
  const rank = LEADING_APP_IDS.indexOf(appId);
  return rank === -1 ? LEADING_APP_IDS.length : rank;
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
  const translateThreads = useTranslations('common.agentThreads');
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
  // Its pages answer 404 while the module is off, except to a super admin.
  const isAgentAvailable =
    isSuperAdmin || apps.some((app) => app.id === AGENT_APP_ID);
  const keptPages = useSidebarKeptPages();
  const workspaceCount = useWorkspaceInboxCount();
  const unseenGenerations = useUnseenGenerationCount();
  const libraryCount = pathname?.includes(APP_ROUTES.LIBRARY.ASSETS)
    ? 0
    : unseenGenerations;
  // Until the brand in the URL has loaded the scope is unknown; the org-wide
  // count would show a wrong number first.
  const messagesBrand = effectiveBrandSlug
    ? brands.find((brand) => brand.slug === effectiveBrandSlug)
    : undefined;
  const messagesUnreadCount = useMessagesUnreadCount(
    messagesBrand ? getBrandEntityId(messagesBrand) || undefined : undefined,
    !effectiveBrandSlug || Boolean(messagesBrand),
  );

  const threads = useAgentChatStore((state) => state.threads);
  const { agentApiService, buildThreadHref, lastConversationHref, resolution } =
    useAgentThreadDirectory();
  const { groups } = useAgentThreadGroups(threads, brandId || null, '');
  const needsYouCount = groups.needsYou.length;

  const activeAppId = getActiveAppId(apps, pathname) ?? null;
  // A page's own menu takes the place of the threads until the person asks for
  // them back, and again once they open a page.
  const sectionKey = activeAppId ?? pathname;
  const [areThreadsShownOver, setAreThreadsShownOver] = useState(false);
  useResetOnChange([sectionKey], () => setAreThreadsShownOver(false));
  const isModuleMenuShown =
    Boolean(moduleMenu) && (isAdminRoute || !areThreadsShownOver);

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
        setAreThreadsShownOver(false);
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

  const morePages: AppSidebarMorePage[] = apps
    .filter((app) => app.id !== AGENT_APP_ID)
    .toSorted((a, b) => getPageRank(a.id) - getPageRank(b.id))
    .map((app) => ({
      ...toPage(app, app.id === activeAppId),
      isKept: keptPages[app.id] ?? false,
    }));

  // A page that may still turn out to be there holds its place, so the rows
  // under it do not move once it is known.
  const possibleActiveAppId = getActiveAppId(possibleApps, pathname);
  const sidebarPages = possibleApps
    .filter((app) => app.id !== AGENT_APP_ID)
    .toSorted((a, b) => getPageRank(a.id) - getPageRank(b.id))
    .filter((app) => keptPages[app.id] || app.id === possibleActiveAppId)
    .map(
      (app) =>
        morePages.find((page) => page.id === app.id) ?? {
          id: app.id,
          isPending: true as const,
        },
    );

  const openLastConversation = () => {
    router.push(lastConversationHref ?? assistantHref);
  };

  const handleKeepChange = (pageId: string, isKept: boolean) => {
    setSidebarPageKept(pageId, isKept);
    if (!isKept && pageId === MESSAGES_APP_ID && activeAppId === pageId) {
      openLastConversation();
      onClose?.();
    }
  };

  const adminPages: AppSidebarMoreLink[] = showAdmin
    ? [
        {
          ...toPage(ADMIN_RAIL_APP, false),
          onOpen: (event) => {
            if (!isAdminInBrowser) return;
            event.preventDefault();
            void getDesktopBridge()?.app.openExternalPath(
              resolveHref(ADMIN_RAIL_APP),
            );
          },
        },
      ]
    : [];

  // The drawer closes once a link in it is followed. Messages is the
  // exception: its conversations are the next thing to pick, and they are here.
  const closeDrawerOnNavigation = (event: MouseEvent<HTMLElement>) => {
    if (!onClose || !(event.target instanceof Element)) return;
    const link = event.target.closest('a[href]');
    if (!link) return;
    const messagesHref = morePages.find(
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
    setAreThreadsShownOver(false);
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

  const footer = <RailAccount orientation="row" />;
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

  return (
    <div className="contents" onClickCapture={closeDrawerOnNavigation}>
      {commands}
      <AppSidebarFrame
        assistant={
          isAgentAvailable
            ? {
                href: assistantHref,
                isActive: agentPath === APP_ROUTES.AGENT.ROOT,
                label: translateThreads('assistant'),
                subtitle:
                  needsYouCount > 0
                    ? translate('needYou', { count: needsYouCount })
                    : translateThreads('assistantHint'),
              }
            : undefined
        }
        footer={footer}
        label={translate('navigation')}
        more={
          <AppSidebarMore
            extraPages={adminPages}
            onKeepChange={handleKeepChange}
            pages={morePages}
          />
        }
        newThread={
          isAgentAvailable
            ? {
                href: newThreadHref,
                isActive: agentPath === APP_ROUTES.AGENT.NEW,
                label: translate('newThread'),
              }
            : undefined
        }
        pages={sidebarPages}
        search={search}
      >
        {isModuleMenuShown ? (
          <>
            <div className="shrink-0 px-1.5 pt-1.5">
              <Button
                className="w-full"
                data-testid="app-sidebar-back-to-threads"
                onClick={() => setAreThreadsShownOver(true)}
                size={ButtonSize.SM}
                variant={ButtonVariant.GHOST}
                withWrapper={false}
              >
                <ArrowLeft
                  aria-hidden="true"
                  className="size-4 text-muted-foreground"
                />
                {translate('backToThreads')}
              </Button>
            </div>
            {embeddedMenu}
          </>
        ) : agentApiService ? (
          <DirectoryThreadsPanel
            apiService={agentApiService}
            brandId={brandId || null}
            getThreadHref={buildThreadHref}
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
