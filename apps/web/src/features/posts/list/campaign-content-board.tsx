'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { PostsService } from '@services/content/posts.service';
import { ReleaseGroupsService } from '@services/content/release-groups.service';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import PublishingContentBoard from '@/features/posts/board/publishing-content-board';
import { createPublishingContentLibraryItems } from '@/features/posts/library/publishing-content-library.helpers';
import { usePublishingItemActions } from '@/features/posts/library/use-publishing-item-actions';
import type { CampaignContentBoardProps } from '@/features/posts/props/publishing-content-board.props';

const NO_POSTS: IPost[] = [];

/**
 * The Posts board over one page of a campaign's releases. A release carries
 * neither its pictures nor its review state, so the board reads the campaign's
 * posts for those, and to delete them.
 */
export default function CampaignContentBoard({
  brandId,
  campaignId,
  hasError,
  isLoading,
  onOpenRelease,
  onRefetch,
  onReleaseChanged,
  onReleaseRemoved,
  organizationId,
  releases,
  sortBySchedule,
}: CampaignContentBoardProps) {
  const { credentials } = useBrand();
  const { href } = useOrgUrl();
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const getPostsService = useAuthedService((token: string) =>
    PostsService.getInstance(token),
  );
  const getReleasesService = useAuthedService((token: string) =>
    ReleaseGroupsService.getInstance(token),
  );
  const {
    data: loadedPosts,
    error: postsError,
    refetch: refetchPosts,
  } = useQuery<IPost[]>({
    enabled: Boolean(campaignId),
    queryFn: async ({ signal }) =>
      (await getPostsService()).findAllPages(
        { ...(brandId ? { brandId } : {}), campaignId, sort: 'createdAt: -1' },
        signal,
      ),
    // `posts-list` is one of the lists a delete reads again.
    queryKey: ['posts-list', 'campaign', organizationId, brandId, campaignId],
  });
  const posts = loadedPosts ?? NO_POSTS;
  const refetchBoard = () => Promise.all([onRefetch(), refetchPosts()]);

  const postsById = useMemo(
    () => new Map(posts.map((post) => [post.id, post])),
    [posts],
  );
  // The releases decide what is on the board, and in which order; the posts
  // only complete them.
  const items = useMemo(() => {
    const itemsById = new Map(
      createPublishingContentLibraryItems({
        articles: [],
        credentials: credentials ?? [],
        newsletters: [],
        posts,
        releases,
      }).map((item) => [item.id, item]),
    );
    return releases.flatMap((release) => itemsById.get(release.id) ?? []);
  }, [credentials, posts, releases]);

  const { renderItemActions } = usePublishingItemActions({
    getPostsService,
    getReleasesService,
    onItemRemoved: (item) => onReleaseRemoved(item.id),
    onOpen: (item) => onOpenRelease(item.id),
    pendingAction,
    postsById,
    reconcileItem: async () => {
      await refetchBoard();
    },
    setPendingAction,
  });

  return (
    <PublishingContentBoard
      getTitleHref={(item) => {
        const firstTargetId = item.release?.targets?.[0]?.id;
        return firstTargetId
          ? href(getPublishingPostHref(firstTargetId))
          : undefined;
      }}
      hasError={hasError || Boolean(postsError)}
      isLoading={isLoading}
      isMoveDisabled={!loadedPosts}
      items={items}
      onReleaseChanged={async (_releaseId, updated) => {
        onReleaseChanged(updated);
        await refetchPosts();
      }}
      onRetry={refetchBoard}
      postsById={postsById}
      renderActions={renderItemActions}
      sortBySchedule={sortBySchedule}
    />
  );
}
