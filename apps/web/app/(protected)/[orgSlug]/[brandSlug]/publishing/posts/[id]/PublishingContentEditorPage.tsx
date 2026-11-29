'use client';
import ArticleEditorContent from '@app/(protected)/[orgSlug]/[brandSlug]/edit/article/[id]/content';
import ArtifactEditorShell from '@app/(protected)/[orgSlug]/[brandSlug]/edit/artifact-editor-shell';
import NewsletterEditorContent from '@app/(protected)/[orgSlug]/[brandSlug]/edit/newsletter/[id]/content';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { PageScope } from '@genfeedai/contracts';
import type { ArtifactEditorType } from '@genfeedai/contracts/constants';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { ArticlesService } from '@services/content/articles.service';
import { NewslettersService } from '@services/content/newsletters.service';
import { useQuery } from '@tanstack/react-query';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { EmptyState } from '@ui/primitives/empty-state';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import PostDetailSkeleton from '@/features/posts/detail/components/PostDetailSkeleton';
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

  if (isPost) {
    return <PublishingContentEditorByKind contentId={contentId} kind="post" />;
  }

  if (postQuery.isPending) {
    return (
      <div className="container mx-auto flex flex-1 flex-col p-6">
        <PostDetailSkeleton />
      </div>
    );
  }

  if (!isReady || otherKindQuery.isLoading) {
    return (
      <ArtifactEditorShell
        artifactLabel="Content"
        title={translate('loadingTitle')}
      >
        <SkeletonCard />
      </ArtifactEditorShell>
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
      <ArtifactEditorShell
        artifactLabel="Content"
        title={translate('loadErrorTitle')}
      >
        <EmptyState title={translate('loadErrorBody')} />
      </ArtifactEditorShell>
    );
  }

  if (!otherKindQuery.data) {
    return (
      <ArtifactEditorShell
        artifactLabel="Content"
        title={translate('missingTitle')}
      >
        <EmptyState title={translate('missingBody')} />
      </ArtifactEditorShell>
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
