import type { CreatorFeedProps } from '@props/content/creator.props';
import Masonry from '@ui/display/masonry/Masonry';
import CreatorArticleTile from './CreatorArticleTile';
import CreatorWallTile from './CreatorWallTile';

/**
 * The creator's wall: posts and articles in the shared `Masonry`, newest first,
 * at most three columns. Posts are portrait and articles landscape, so each
 * tile keeps its own shape and the columns fill from the top. The order comes
 * from the caller, which merges the two lists.
 */
export default function CreatorFeed({
  brand,
  handle,
  items,
}: CreatorFeedProps): React.ReactElement | null {
  if (items.length === 0) {
    return null;
  }

  return (
    <Masonry isList maxColumns={3}>
      {items.map((item) =>
        item.kind === 'post' ? (
          <CreatorWallTile
            brand={brand}
            handle={handle}
            key={item.post.id}
            post={item.post}
          />
        ) : (
          <CreatorArticleTile
            article={item.article}
            handle={handle}
            key={item.article.id}
          />
        ),
      )}
    </Masonry>
  );
}
