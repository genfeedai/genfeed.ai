import type {
  AgentWhatWorkedItem,
  OutlierLibraryPostRecord,
} from '@genfeedai/contracts/interfaces';

/**
 * A post of the outlier library as the cards list it: its creator, linked
 * cover, address and the counts its platform reported. A count that was not
 * reported is left out, never zero.
 */
export function toOutlierWorkedItem(
  post: OutlierLibraryPostRecord,
): AgentWhatWorkedItem {
  return {
    author: {
      ...(post.creator.avatarUrl ? { avatarUrl: post.creator.avatarUrl } : {}),
      handle: post.creator.handle,
      ...(post.creator.displayName ? { name: post.creator.displayName } : {}),
    },
    ...(post.comments === null ? {} : { comments: post.comments }),
    ...(post.coverUrl ? { coverUrl: post.coverUrl } : {}),
    id: post.id,
    ...(post.likes === null ? {} : { likes: post.likes }),
    multiple: post.outlierRatio,
    platform: post.platform,
    postedAt: post.publishedAt.toISOString(),
    ...(post.saves === null ? {} : { saves: post.saves }),
    ...(post.shares === null ? {} : { shares: post.shares }),
    source: 'outlier',
    title: post.captionExcerpt || `@${post.creator.handle}`,
    url: post.url,
    views: post.views,
  };
}
