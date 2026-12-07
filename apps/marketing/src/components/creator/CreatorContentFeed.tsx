'use client';

import type { CreatorContentFeedProps } from '@props/content/creator.props';
import Masonry from '@ui/display/masonry/Masonry';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { useState } from 'react';
import CreatorContentCard from './CreatorContentCard';

type ContentFilter = 'all' | 'articles' | 'posts';

/**
 * Every post and article of a creator, newest first, in the blog's card grid.
 * The server renders every card, so each link is in the HTML; the control only
 * narrows the list to one kind.
 */
export default function CreatorContentFeed({
  items,
}: CreatorContentFeedProps): React.ReactElement {
  const [filter, setFilter] = useState<ContentFilter>('all');
  const postCount = items.filter((item) => item.kind === 'post').length;
  const articleCount = items.length - postCount;
  const shown =
    filter === 'all'
      ? items
      : items.filter(
          (item) => item.kind === (filter === 'posts' ? 'post' : 'article'),
        );

  return (
    <div className="space-y-6">
      {postCount > 0 && articleCount > 0 ? (
        <SegmentedControl<ContentFilter>
          ariaLabel="Show"
          onValueChange={setFilter}
          options={[
            {
              badge: <span className="text-foreground/40">{items.length}</span>,
              label: 'All',
              value: 'all',
            },
            {
              badge: <span className="text-foreground/40">{postCount}</span>,
              label: 'Posts',
              value: 'posts',
            },
            {
              badge: <span className="text-foreground/40">{articleCount}</span>,
              label: 'Articles',
              value: 'articles',
            },
          ]}
          value={filter}
        />
      ) : null}
      <Masonry gap={16} isList maxColumns={3} minColumnWidth={280}>
        {shown.map((item) => (
          <CreatorContentCard item={item} key={`${item.kind}-${item.id}`} />
        ))}
      </Masonry>
    </div>
  );
}
