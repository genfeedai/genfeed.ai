import type { CreatorFeedProps } from '@props/content/creator.props';
import OrderedMasonry from '@ui/display/masonry/OrderedMasonry';
import CreatorArticleTile from './CreatorArticleTile';
import CreatorWallTile from './CreatorWallTile';
import { CREATOR_MASONRY_MAX_COLUMNS } from './creator-masonry.constant';

/**
 * The creator's wall: posts and articles as one masonry grid, newest first.
 * It is the app's `OrderedMasonry`, so tiles keep their own shape and the
 * order across the rows is the order the caller gives, which merges the two
 * lists.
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
    <OrderedMasonry maxColumns={CREATOR_MASONRY_MAX_COLUMNS}>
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
    </OrderedMasonry>
  );
}
