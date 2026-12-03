import {
  CREATOR_PROFILE_TABS,
  type CreatorProfileTab,
  creatorProfilePath,
  creatorProfileTypePath,
} from '@genfeedai/contracts/constants';
import type { CreatorTabsProps } from '@props/content/creator.props';
import { SegmentedControl } from '@ui/primitives/segmented-control';

const TAB_LABELS: Record<CreatorProfileTab, string> = {
  articles: 'Articles',
  images: 'Images',
  posts: 'Posts',
  videos: 'Videos',
};

/**
 * What the wall shows: everything, or one kind of work. Each choice is the
 * same page with a `?type=` query, so every one stays a plain, crawlable link,
 * and none moves the reader: the strip is pinned to the top of the window and a click
 * keeps the page where it is. A kind with nothing in it is left out.
 *
 * A `filter` for the chosen kind shares the row, right-aligned.
 */
export default function CreatorTabs({
  active,
  counts,
  filter,
  handle,
}: CreatorTabsProps): React.ReactElement {
  const tabs = [
    {
      count: null,
      href: creatorProfilePath(handle),
      key: null,
      label: 'All',
    },
    ...CREATOR_PROFILE_TABS.filter((tab) => counts[tab] > 0).map((tab) => ({
      count: counts[tab],
      href: creatorProfileTypePath(handle, tab),
      key: tab,
      label: TAB_LABELS[tab],
    })),
  ];

  return (
    <div className="sticky top-0 z-20 -mx-4 flex items-center justify-between gap-2 bg-background/90 px-4 py-2 backdrop-blur lg:-mx-6 lg:px-6">
      <SegmentedControl
        ariaLabel="Profile sections"
        options={tabs.map((tab) => ({
          ariaLabel:
            tab.count === null ? undefined : `${tab.label} ${tab.count}`,
          badge:
            tab.count === null ? null : (
              <span className="text-foreground/40">{tab.count}</span>
            ),
          href: tab.href,
          label: tab.label,
          scroll: false,
          value: tab.key ?? 'all',
        }))}
        type="link"
        value={active ?? 'all'}
      />
      {filter}
    </div>
  );
}
