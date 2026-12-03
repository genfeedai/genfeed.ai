import type { CreatorFeedProps } from '@props/content/creator.props';
import CreatorArticleTile from './CreatorArticleTile';
import CreatorMasonry from './CreatorMasonry';
import CreatorWallTile from './CreatorWallTile';

/**
 * The creator's wall: posts and articles as one masonry grid, newest first.
 * Posts are portrait and articles landscape, so each tile keeps its own shape.
 * The order comes from the caller, which merges the two lists.
 */
export default function CreatorFeed({
  brand,
  handle,
  items,
}: CreatorFeedProps): React.ReactElement | null {
  return (
    <CreatorMasonry
      items={items.map((item) =>
        item.kind === 'post'
          ? {
              id: item.post.id,
              node: (
                <CreatorWallTile
                  brand={brand}
                  handle={handle}
                  post={item.post}
                />
              ),
            }
          : {
              id: item.article.id,
              node: (
                <CreatorArticleTile article={item.article} handle={handle} />
              ),
            },
      )}
    />
  );
}
