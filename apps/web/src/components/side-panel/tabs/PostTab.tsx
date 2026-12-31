'use client';

import { AppPublishingCatalogBoundary } from '@app-i18n/AppGlobalModalIntlBoundary';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant, PageScope } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { IPaginatedResponse } from '@genfeedai/contracts/interfaces';
import { stripHtmlToSingleLine } from '@genfeedai/helpers/security/strip-html.helper';
import {
  getPostsPlatformLabel,
  getPublishingPostHref,
} from '@helpers/content/posts.helper';
import { getPlatformIconComponent } from '@helpers/ui/platform-icon/platform-icon.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { Post } from '@models/content/post.model';
import { PostsService } from '@services/content/posts.service';
import { formatThreadTime } from '@ui/lists/thread-list/group-by-recency';
import {
  ThreadListRow,
  useLocalDayClock,
} from '@ui/lists/thread-list/ThreadList';
import { Button } from '@ui/primitives/button';
import { SHELL_PANEL_TOOLBAR_CLASS } from '@ui-constants/shell-chrome.constant';
import { ArrowLeft, FileText } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import SidebarViewSwitcher from '@/components/sidebar-views/SidebarViewSwitcher';
import PostDetailPanel from '@/features/posts/detail/PostDetailPanel';
import ReleaseTargetStateBadge from '@/features/posts/shared/ReleaseTargetStateBadge';
import SidePanelList from '../SidePanelList';

const POST_LIMIT = 20;

/** The open post's views; the top row's tabs belong to the page's selection. */
function OpenPostViews() {
  const views = useContextSidebar()?.views;
  return views ? <SidebarViewSwitcher {...views} /> : null;
}

/** The brand's newest posts; one opens in place, as Publishing shows it. */
export default function PostTab() {
  const translate = useTranslations('common.sidePanel');
  const locale = useLocale();
  const now = useLocalDayClock();
  const { href } = useOrgUrl();
  const { brandId, organizationId } = useBrand();
  const [openPostId, setOpenPostId] = useState<string | null>(null);
  const { data, isError, isPending, refetch } = useAuthedQuery<
    PostsService,
    IPaginatedResponse<Post>
  >({
    enabled: Boolean(brandId),
    queryFn: (service, signal) =>
      service.findAllPage(
        { brandId, limit: POST_LIMIT, page: 1, sort: 'createdAt: -1' },
        signal,
      ),
    queryKey: ['side-panel-posts', organizationId, brandId],
    service: (token: string) => PostsService.getInstance(token),
  });
  const posts = data?.items ?? [];

  if (openPostId) {
    return (
      <ContextSidebarProvider>
        <div className={SHELL_PANEL_TOOLBAR_CLASS}>
          <Button
            icon={<ArrowLeft className="size-4" />}
            label={translate('backToPosts')}
            onClick={() => setOpenPostId(null)}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
          <Link
            className="ml-auto shrink-0 rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            href={href(getPublishingPostHref(openPostId))}
          >
            {translate('openPost')}
          </Link>
          <OpenPostViews />
        </div>
        <ContextSidebarOutlet className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto" />
        <AppPublishingCatalogBoundary>
          <PostDetailPanel
            onClose={() => setOpenPostId(null)}
            postId={openPostId}
            scope={PageScope.PUBLISHING}
          />
        </AppPublishingCatalogBoundary>
      </ContextSidebarProvider>
    );
  }

  return (
    <SidePanelList
      emptyTitle={translate('empty.post')}
      isEmpty={posts.length === 0}
      isError={isError && posts.length === 0}
      isLoading={isPending}
      onRetry={() => void refetch()}
      viewAll={{
        href: href(APP_ROUTES.PUBLISHING.POSTS),
        label: translate('viewAll.posts'),
      }}
    >
      <AppPublishingCatalogBoundary>
        <ul className="-mx-2 flex flex-col">
          {posts.map((post) => {
            const PlatformIcon =
              (post.platform && getPlatformIconComponent(post.platform)) ||
              FileText;
            return (
              <ThreadListRow
                badge={
                  <ReleaseTargetStateBadge
                    executionState={post.targetExecutionState}
                    isConvertingVideo={post.isConvertingVideo}
                    isProviderDraft={post.isProviderDraft}
                    platform={post.platform}
                  />
                }
                key={post.id}
                leading={
                  <PlatformIcon
                    aria-hidden="true"
                    className="size-4 text-muted-foreground"
                  />
                }
                onSelect={() => setOpenPostId(post.id)}
                pictureSize="lg"
                status={null}
                subtitle={
                  post.platform ? getPostsPlatformLabel(post.platform) : null
                }
                time={formatThreadTime(
                  post.publishedAt ?? post.scheduledDate ?? post.createdAt,
                  locale,
                  now,
                )}
                title={
                  post.label?.trim() ||
                  stripHtmlToSingleLine(post.description) ||
                  translate('untitledPost')
                }
              />
            );
          })}
        </ul>
      </AppPublishingCatalogBoundary>
    </SidePanelList>
  );
}
