'use client';
import ArticleEditorContent from '@app/(protected)/[orgSlug]/[brandSlug]/edit/article/[id]/content';
import NewsletterEditorContent from '@app/(protected)/[orgSlug]/[brandSlug]/edit/newsletter/[id]/content';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { PageScope } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  type ArtifactEditorType,
} from '@genfeedai/contracts/constants';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { ArticlesService } from '@services/content/articles.service';
import { NewslettersService } from '@services/content/newsletters.service';
import { useQuery } from '@tanstack/react-query';
import { redirect } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import PostDetailSkeleton from '@/features/posts/detail/components/PostDetailSkeleton';
import PostDetailUnavailable from '@/features/posts/detail/components/PostDetailUnavailable';
import PostDetail from '@/features/posts/detail/post-detail';
import { usePostDetailQuery } from '@/features/posts/hooks/use-post-detail/use-post-detail-query';
import type { PublishingContentEditorPageProps } from '@/features/posts/props/publishing-content-editor-page.props';
import {
  type PublishingContentKind,
  resolveNonPostContentKindFromId,
} from './resolve-publishing-content-kind';

export type { PublishingContentKind };

/**
 * Type-aware content desk under `/publishing/posts/:id`.
 *
 * Kind is resolved from the **entity the id belongs to** (post / article /
 * newsletter services). There is no shared row with a `type` field — three
 * tables share one desk URL — so we probe identity instead of trusting
 * `?kind=` (which breaks if the user strips the query string).
 */
export default function PublishingContentEditorPage({
  contentId,
}: PublishingContentEditorPageProps): ReactElement {
  const { isReady } = useBrand();
  const { href } = useOrgUrl();
  const postsListHref = href(APP_ROUTES.PUBLISHING.POSTS);
  const translate = useTranslations('pages.posts.desk');
  const getArticlesService = useAuthedService((token: string) =>
    ArticlesService.getInstance(token),
  );
  const getNewslettersService = useAuthedService((token: string) =>
    NewslettersService.getInstance(token),
  );

  // The post is read first, under the key the post editor reads too, so the
  // editor mounts onto a warm cache: one request, started as soon as the
  // viewer is known, not after the workspace scope resolves.
  const postQuery = usePostDetailQuery({ postId: contentId });
  const isPost = Boolean(postQuery.data);
  // Only a clean miss sends the desk looking at other tables: a post read that
  // failed says nothing about which kind the id is.
  const isPostMissing = postQuery.isSuccess && !isPost;

  const otherKindQuery = useQuery({
    enabled: isReady && isPostMissing,
    queryFn: async ({ signal }) => {
      const [articles, newsletters] = await Promise.all([
        getArticlesService(),
        getNewslettersService(),
      ]);
      return resolveNonPostContentKindFromId(
        contentId,
        { articles, newsletters },
        signal,
      );
    },
    queryKey: ['publishing-content-kind', contentId],
    retry: false,
    staleTime: 60_000,
  });

  // A thread reply or first comment has no page of its own: it opens as part
  // of the post it belongs to.
  const parentPostId = postQuery.data?.parentId;
  if (parentPostId) {
    redirect(href(getPublishingPostHref(parentPostId)));
  }

  if (isPost) {
    return <PublishingContentEditorByKind contentId={contentId} kind="post" />;
  }

  const unavailableWrapper = 'container mx-auto flex flex-1 flex-col p-6';

  // No header strip in any of these states: the page body carries the state
  // alone, like every other record page.
  if (postQuery.isPending || !isReady || otherKindQuery.isLoading) {
    return (
      <div className={unavailableWrapper}>
        <PostDetailSkeleton />
      </div>
    );
  }

  if (otherKindQuery.isError || postQuery.isError) {
    // A failed read is not a missing record: only a clean miss on every table
    // says the id is unknown.
    if (otherKindQuery.data) {
      return (
        <PublishingContentEditorByKind
          contentId={contentId}
          kind={otherKindQuery.data}
        />
      );
    }
    return (
      <div className={unavailableWrapper}>
        <PostDetailUnavailable
          description={translate('loadErrorDescription')}
          kind="error"
          onRetry={() => {
            if (postQuery.isError) void postQuery.refetch();
            if (otherKindQuery.isError) void otherKindQuery.refetch();
          }}
          postsListHref={postsListHref}
          title={translate('loadErrorTitle')}
        />
      </div>
    );
  }

  if (!otherKindQuery.data) {
    return (
      <div className={unavailableWrapper}>
        <PostDetailUnavailable
          description={translate('missingDescription')}
          kind="not-found"
          postsListHref={postsListHref}
          title={translate('missingTitle')}
        />
      </div>
    );
  }

  return (
    <PublishingContentEditorByKind
      contentId={contentId}
      kind={otherKindQuery.data}
    />
  );
}

function PublishingContentEditorByKind({
  contentId,
  kind,
}: {
  contentId: string;
  kind: ArtifactEditorType;
}): ReactElement {
  if (kind === 'article') {
    return <ArticleEditorContent artifactId={contentId} />;
  }

  if (kind === 'newsletter') {
    return <NewsletterEditorContent artifactId={contentId} />;
  }

  return (
    <PostDetail
      postId={contentId}
      scope={PageScope.PUBLISHING}
      presentation="page"
    />
  );
}
