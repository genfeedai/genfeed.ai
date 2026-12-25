'use client';
import type { IPost } from '@genfeedai/contracts/interfaces';
import type { TableColumn } from '@props/ui/display/table.props';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import PublishingContentStatus from '@/features/posts/library/publishing-content-status';
import PublishingPostHoverPreview from '@/features/posts/library/publishing-post-hover-preview';
import type { PublishingContentLibraryItem } from './publishing-content-library.helpers';

/** The one platform every channel of this row is on, if there is one. */
function sharedPlatform(
  item: PublishingContentLibraryItem,
): string | undefined {
  const platforms = new Set(item.channels ?? [item.channel]);
  return platforms.size === 1 ? [...platforms][0] : undefined;
}

export function usePublishingContentColumns(
  postsById: ReadonlyMap<string, IPost>,
  renderIdentity: (item: PublishingContentLibraryItem) => ReactNode,
): TableColumn<PublishingContentLibraryItem>[] {
  const translateText = useTranslations('pages.posts.contentLibrary');
  return [
    {
      className: 'w-full md:w-auto',
      header: translateText('content'),
      key: 'title',
      sortable: false,
      render: (item) => (
        <PublishingPostHoverPreview
          post={postsById.get(item.id)}
          release={item.release}
        >
          {renderIdentity(item)}
          <div className="mt-2 flex flex-wrap items-center gap-2 md:hidden">
            <PublishingContentStatus
              isProviderDraft={item.isProviderDraft}
              isRemovedFromPlatform={item.isRemovedFromPlatform}
              platform={sharedPlatform(item)}
              publishedAt={item.publishedAt}
              scheduledAt={item.scheduledAt}
              status={item.status}
            />
          </div>
        </PublishingPostHoverPreview>
      ),
    },
    {
      // Wide enough that the row's hover actions, which sit over the right
      // edge, never cover the badge.
      className: 'hidden md:table-cell md:w-80',
      header: translateText('status'),
      key: 'status',
      // One column: the badge says where the post is; hovering it says when
      // it went out or when it goes out.
      render: (item) => (
        <PublishingContentStatus
          isProviderDraft={item.isProviderDraft}
          isRemovedFromPlatform={item.isRemovedFromPlatform}
          platform={sharedPlatform(item)}
          publishedAt={item.publishedAt}
          scheduledAt={item.scheduledAt}
          status={item.status}
        />
      ),
    },
  ];
}
