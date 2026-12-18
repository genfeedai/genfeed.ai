'use client';

import { PostsLayoutContext } from '@contexts/posts/posts-layout-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useSidebarNavigation } from '@genfeedai/contexts/ui/sidebar-navigation-context';
import { ModalEnum } from '@genfeedai/contracts';
import {
  createArtifactEditorRoute,
  PUBLISHING_CONTENT_REFRESH_EVENT,
} from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import { Newspaper } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Suspense, useCallback, useEffect } from 'react';
import {
  LazyModalArticle,
  LazyModalNewsletter,
  LazyModalPost,
} from '@/components/lazy/modal/LazyModal';
import { usePostsLayoutSlots } from '@/features/posts/hooks/use-posts-layout-slots/use-posts-layout-slots';

const NOOP_POSTS_LAYOUT_CONTEXT_VALUE = {
  setOverflowNode: () => {
    /* noop */
  },
  setFiltersNode: () => {
    /* noop */
  },
  setLeadingNode: () => {
    /* noop */
  },
  setIsRefreshing: () => {
    /* noop */
  },
  setRefresh: () => {
    /* noop */
  },
  setScheduleActionsNode: () => {
    /* noop */
  },
  setViewToggleNode: () => {
    /* noop */
  },
};

function PublishingLayoutContentContent({ children }: { children: ReactNode }) {
  const { push, refresh } = useRouter();
  const pathname = usePathname();
  const { href } = useOrgUrl();
  const { credentials } = useBrand();
  const menu = useTranslations('common.menu');
  const translate = useTranslations('pages.publishing.layout');
  // Posts, Calendar and the other Publishing pages share this layout, so the
  // page header names the page the menu has open, not the section.
  const { breadcrumbPageLabel } = useSidebarNavigation();

  const { contextValue: mainContextValue, slots } = usePostsLayoutSlots();
  const {
    refreshFn,
    isRefreshing,
    filtersNode,
    leadingNode,
    overflowNode,
    viewToggleNode,
    scheduleActionsNode,
  } = slots;

  const pathSegments = (pathname ?? '').split('/').filter(Boolean);
  const publishingSegmentIndex = pathSegments.lastIndexOf('publishing');
  const routeSuffix =
    publishingSegmentIndex === -1
      ? []
      : pathSegments.slice(publishingSegmentIndex + 1);
  // Content desk, Campaigns, batch reviews and Newsletter own their controls.
  const hasOwnPageLayout =
    (routeSuffix[0] === 'posts' && routeSuffix.length === 2) ||
    routeSuffix[0] === 'batches' ||
    routeSuffix[0] === 'campaigns' ||
    routeSuffix[0] === 'newsletter';
  const handleRefresh = useCallback(() => {
    if (typeof refreshFn !== 'function') {
      refresh();
      return;
    }
    const result = refreshFn();
    if (typeof result === 'function') {
      void result();
    }
  }, [refreshFn, refresh]);

  // Posts, releases or articles changed outside this page (the agent drafted
  // or scheduled one): the desk reloads through the refresh it registered.
  // use-effect-audit: ignore subscribes to browser events
  useEffect(() => {
    if (hasOwnPageLayout) {
      return;
    }

    window.addEventListener(PUBLISHING_CONTENT_REFRESH_EVENT, handleRefresh);
    return () =>
      window.removeEventListener(
        PUBLISHING_CONTENT_REFRESH_EVENT,
        handleRefresh,
      );
  }, [handleRefresh, hasOwnPageLayout]);

  const campaignCalendar =
    routeSuffix[0] === 'campaigns' && routeSuffix[2] === 'calendar';

  return (
    <PostsLayoutContext.Provider
      value={
        hasOwnPageLayout ? NOOP_POSTS_LAYOUT_CONTEXT_VALUE : mainContextValue
      }
    >
      {hasOwnPageLayout ? (
        children
      ) : (
        <Container
          // Page-width container: the toolbar compacts when the inspector
          // narrows the page (see the `@…/publishing:` tiers below and in the
          // posts library toolbar) instead of wrapping onto a second row.
          className="@container/publishing"
          label={
            routeSuffix[0] === 'approvals'
              ? menu('approvals')
              : breadcrumbPageLabel || translate('title')
          }
          icon={Newspaper}
          titleVisibility="sr-only"
          leading={leadingNode}
          refresh={
            <ButtonRefresh
              onClick={handleRefresh}
              isRefreshing={isRefreshing}
            />
          }
          overflow={overflowNode}
          right={
            <SubbarControls
              filters={filtersNode}
              secondaryActions={scheduleActionsNode}
              views={viewToggleNode}
            />
          }
        >
          {children}
        </Container>
      )}
      {!campaignCalendar && (
        <LazyModalArticle
          onCreated={(ids) => {
            const id = Array.isArray(ids) ? ids[0] : ids;
            if (id) push(href(createArtifactEditorRoute('article', id)));
          }}
        />
      )}
      <LazyModalNewsletter
        onCreated={(id) =>
          push(href(createArtifactEditorRoute('newsletter', id)))
        }
      />
      <LazyModalPost
        isComposer
        credentials={credentials}
        modalId={ModalEnum.POST_COMPOSE}
        onConfirm={handleRefresh}
      />
    </PostsLayoutContext.Provider>
  );
}

export default function PublishingLayoutContent(
  props: Parameters<typeof PublishingLayoutContentContent>[0],
) {
  return (
    <Suspense fallback={null}>
      <PublishingLayoutContentContent {...props} />
    </Suspense>
  );
}
