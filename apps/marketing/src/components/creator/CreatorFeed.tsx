import type { CreatorFeedProps } from '@props/content/creator.props';
import Masonry from '@ui/display/masonry/Masonry';
import CreatorArticleTile from './CreatorArticleTile';
import CreatorWallTile from './CreatorWallTile';

/**
 * One kind of the creator's work in the shared `Masonry`, newest first, in at
 * most two columns that sit in the profile's one centered column. Posts are
 * portrait and articles landscape, so each tile keeps its own shape and the
 * columns fill from the top. A phone fits two columns of posts when the caller
 * passes a narrower `minColumnWidth`.
 */
export default function CreatorFeed({
  brand,
  handle,
  items,
  minColumnWidth,
}: CreatorFeedProps): React.ReactElement | null {
  if (items.length === 0) {
    return null;
  }

  return (
    <Masonry gap={12} isList maxColumns={2} minColumnWidth={minColumnWidth}>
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
