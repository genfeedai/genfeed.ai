'use client';

import { useAgentChatStore } from '@genfeedai/agent';
import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { getBrandEntityId } from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
import { useOptionalUser } from '@genfeedai/contexts/user/user-context/user-context';
import { ButtonVariant, PlatformRole } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createBrandAppRoute,
  createOrganizationAppRoute,
} from '@genfeedai/contracts/constants';
import type { AppRailItemConfig } from '@genfeedai/contracts/interfaces/ui/app-rail.interface';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Button } from '@ui/primitives/button';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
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
import AppSidebarFrame from '@/components/shell/app-sidebar/AppSidebarFrame';
import AppSidebarMore from '@/components/shell/app-sidebar/AppSidebarMore';
import {
  setSidebarPageKept,
  useSidebarKeptPages,
} from '@/components/shell/app-sidebar/sidebar-pages.store';
import {
  clearUnseenGenerations,
  useUnseenGenerationCount,
} from '@/components/shell/generation-unseen.store';
import { resolveShellScope } from '@/components/shell/shell-scope';
import {
  useAvailableRailApps,
  useHasAppsBeyondDashboard,
} from '@/components/shell/use-available-rail-apps';
import { useMessagesUnreadCount } from '@/components/shell/use-messages-unread-count';
import AgentThreadsPanel from '@/components/workspace-shell/AgentThreadsPanel';
import { useAgentThreadDirectory } from '@/components/workspace-shell/agent-thread-directory.provider';
import { useAgentThreadGroups } from '@/components/workspace-shell/use-agent-thread-groups';
import { useWorkspaceInboxCount } from '@/hooks/data/tasks/use-workspace-inbox-count';
import { useKeepRoutesPrefetched } from '@/hooks/navigation/use-keep-routes-prefetched/use-keep-routes-prefetched';
import { useIsDesktopClient } from '@/hooks/ui/use-is-desktop-client/use-is-desktop-client';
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

  const { apps } = useAvailableRailApps();
  const hasAppsBeyondDashboard = useHasAppsBeyondDashboard();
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
  const {
    agentApiService,
    buildThreadHref,
    isLoading: isLoadingThreads,
    resolution,
    shownConversationRef,
  } = useAgentThreadDirectory();
  const { groups } = useAgentThreadGroups(threads, brandId || null, '');
  const needsYouCount = groups.needsYou.length;

  const activeAppId = getActiveAppId(apps, pathname) ?? null;
  // A page's own menu takes the place of the threads until the person asks for
  // them back, and again once they open a page.
  const sectionKey = activeAppId ?? pathname;
  const [threadsShownOver, setThreadsShownOver] = useState<string | null>(null);
  const isModuleMenuShown =
    Boolean(moduleMenu) && (isAdminRoute || threadsShownOver !== sectionKey);

  const assistantHref = activeHref(APP_ROUTES.AGENT.ROOT);
  const newThreadHref = activeHref(APP_ROUTES.AGENT.NEW);
  useKeepRoutesPrefetched([assistantHref, newThreadHref]);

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
        setThreadsShownOver(null);
        if (app.id === LIBRARY_APP_ID) clearUnseenGenerations();
        captureAppRailNavigation({
          from_app: activeAppId,
          surface: onClose ? 'drawer' : 'desktop',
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

  const openLastConversation = () => {
    const last = shownConversationRef.current;
    const isThread = last !== null && last !== 'assistant' && last !== 'new';
    router.push(
      isThread
        ? buildThreadHref(last)
        : activeHref(
            last === 'new' ? APP_ROUTES.AGENT.NEW : APP_ROUTES.AGENT.ROOT,
          ),
    );
  };

  const handleKeepChange = (pageId: string, isKept: boolean) => {
    setSidebarPageKept(pageId, isKept);
    if (!isKept && pageId === MESSAGES_APP_ID && activeAppId === pageId) {
      openLastConversation();
    }
  };

  const showAdmin = isSuperAdmin || isAdminInBrowser;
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
      <AppSidebarFrame
        assistant={{
          href: assistantHref,
          isActive: agentPath === APP_ROUTES.AGENT.ROOT,
          label: translateThreads('assistant'),
          subtitle:
            needsYouCount > 0
              ? translate('needYou', { count: needsYouCount })
              : translateThreads('assistantHint'),
        }}
        footer={footer}
        label={translate('navigation')}
        more={
          <AppSidebarMore
            appsHref={
              hasAppsBeyondDashboard
                ? createOrganizationAppRoute(
                    effectiveOrgSlug,
                    APP_ROUTES.APPS.ROOT,
                  )
                : undefined
            }
            extraPages={adminPages}
            onKeepChange={handleKeepChange}
            pages={morePages}
          />
        }
        newThread={{
          href: newThreadHref,
          isActive: agentPath === APP_ROUTES.AGENT.NEW,
          label: translate('newThread'),
        }}
        pages={morePages.filter((page) => page.isKept || page.isActive)}
        search={search}
      >
        {isModuleMenuShown ? (
          <>
            <div className="shrink-0 px-1.5 pt-1.5">
              <Button
                className={cn(
                  'flex h-control-sm w-full items-center justify-start gap-2 rounded px-2.5 py-1 text-sm font-medium text-foreground/80 hover:bg-foreground/5 hover:text-foreground',
                  SHELL_CHROME_FOCUS_CLASS,
                )}
                data-testid="app-sidebar-back-to-threads"
                onClick={() => setThreadsShownOver(sectionKey)}
                variant={ButtonVariant.UNSTYLED}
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
          <AgentThreadsPanel
            apiService={agentApiService}
            brandId={brandId || null}
            getThreadHref={buildThreadHref}
            hasMoreResolved={resolution.hasMoreResolved}
            isLoading={isLoadingThreads}
            isLoadingMoreResolved={resolution.isLoadingMoreResolved}
            onLoadMoreResolved={resolution.loadMoreResolved}
            onReopenThread={resolution.reopenThread}
            onResolveThread={resolution.resolveThread}
            openThreadId={extractAgentConversationId(pathname)}
            pendingThreadIds={resolution.pendingThreadIds}
            resolvedThreads={resolution.resolvedThreads}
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
      <AppProtectedSidebarContent {...props} />
    </Suspense>
  );
}
