'use client';

import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import type { PageScope } from '@genfeedai/contracts';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { useTranslations } from 'next-intl';
import { lazy, Suspense } from 'react';

// The detail (and the HTML sanitizer it renders content with) only downloads
// once a post is selected, not with every list that can open one.
const PostDetail = lazy(() => import('@/features/posts/detail/post-detail'));

export interface PostDetailPanelProps {
  postId: string | null;
  scope: PageScope;
  onClose: () => void;
}

/** The selected post's detail in the shell's right context sidebar. */
export default function PostDetailPanel({
  postId,
  scope,
  onClose,
}: PostDetailPanelProps) {
  const translate = useTranslations('pages.posts.detail');

  if (!postId) {
    return null;
  }

  return (
    <Suspense
      fallback={
        // Same selection and skeleton the detail opens with, so the sidebar
        // does not wait for the download.
        <ContextSidebarPanel
          onClose={onClose}
          selection={{
            id: postId,
            kind: 'post',
            origin: 'user',
            title: translate('title'),
          }}
        >
          <div className="p-4" data-testid="post-detail-skeleton">
            <SkeletonCard showImage={false} />
          </div>
        </ContextSidebarPanel>
      }
    >
      <PostDetail
        onClose={onClose}
        postId={postId}
        presentation="sidebar"
        scope={scope}
      />
    </Suspense>
  );
}
