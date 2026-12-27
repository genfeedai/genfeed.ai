'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
} from '@genfeedai/contracts';
import { ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import type { IPost } from '@genfeedai/contracts/interfaces';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import RemovedPostBadge from '@/features/posts/shared/RemovedPostBadge';
import UnreachablePostBadge from '@/features/posts/shared/UnreachablePostBadge';
import { useProviderDraftLabel } from '@/features/posts/shared/use-provider-draft-label';
import { usePublishingContentTime } from '../hooks/use-publishing-content-time/use-publishing-content-time';
import {
  formatPublishingContentStatus,
  type PublishingContentLibraryItem,
  sharedPlatform,
  sortPublishingContentLibraryItems,
} from './publishing-content-library.helpers';
import PublishingPostHoverPreview from './publishing-post-hover-preview';

const ORDER = [
  'attention',
  'draft',
  'ready_for_review',
  'paused',
  'pending',
  'queued',
  'scheduled',
  'processing',
  'publishing',
  'published',
];

function CardTime({ item }: { item: PublishingContentLibraryItem }) {
  const time = usePublishingContentTime(
    item.publishedAt,
    item.status === 'scheduled' ? item.scheduledAt : null,
    'medium',
  );
  return time ? (
    <time
      className="text-xs text-muted-foreground"
      dateTime={time.date.toISOString()}
    >
      {time.label}
    </time>
  ) : null;
}

export default function PublishingContentBoard({
  items,
  postsById,
  renderIdentity,
  renderActions,
  isAttention,
  sortBySchedule,
}: {
  items: PublishingContentLibraryItem[];
  postsById: ReadonlyMap<string, IPost>;
  renderIdentity: (item: PublishingContentLibraryItem) => ReactNode;
  renderActions: (item: PublishingContentLibraryItem) => ReactNode;
  isAttention: (item: PublishingContentLibraryItem) => boolean;
  sortBySchedule: boolean;
}) {
  const [limits, setLimits] = useState<Record<string, number>>({});
  const board = useTranslations('pages.posts.board');
  const translate = useTranslations('pages.posts.list.collection');
  const providerDraftLabel = useProviderDraftLabel();
  const titles = new Map([
    ['attention', translate('needsYou')],
    ['provider_draft', providerDraftLabel()],
    ['draft', board('columns.draft')],
    ['published', board('columns.published')],
    ['scheduled', board('columns.scheduled')],
    ['failed', board('columns.failed')],
    ['ready_for_review', board('columns.review')],
  ]);
  const groups = new Map<string, PublishingContentLibraryItem[]>();
  for (const item of items) {
    const key = isAttention(item)
      ? 'attention'
      : item.isProviderDraft
        ? 'provider_draft'
        : item.status;
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  const lanes = new Set([...ORDER, ...groups.keys()]);
  return (
    <div className="flex items-start gap-4 overflow-x-auto pb-4">
      {[...lanes].map((key) => {
        const group = groups.get(key);
        if (!group) return null;
        const limit = limits[key] ?? ITEMS_PER_PAGE;
        const title = titles.get(key) ?? formatPublishingContentStatus(key);
        const cards =
          key === 'scheduled' && sortBySchedule
            ? sortPublishingContentLibraryItems(group, 'scheduled-earliest')
            : group;
        return (
          <section
            key={key}
            aria-label={title}
            className="min-w-[min(18rem,88%)] max-w-sm flex-1 space-y-2"
          >
            <h2 className="flex items-center gap-2 px-1 text-sm font-medium">
              {title}
              <span className="text-xs tabular-nums text-muted-foreground">
                {cards.length}
              </span>
            </h2>
            {cards.slice(0, limit).map((item) => (
              <Card
                as="article"
                key={`${item.type}:${item.id}`}
                padding={CardPadding.SM}
                gap={CardGap.SM}
              >
                <PublishingPostHoverPreview
                  post={postsById.get(item.id)}
                  release={item.release}
                >
                  {renderIdentity(item)}
                </PublishingPostHoverPreview>
                {item.removedFromPlatformAt ? (
                  <RemovedPostBadge
                    className="self-start"
                    platform={sharedPlatform(item)}
                    removedAt={item.removedFromPlatformAt}
                  />
                ) : item.needsLiveCheck ? (
                  <UnreachablePostBadge className="self-start" />
                ) : null}
                <div className="flex items-center justify-between gap-1">
                  {key === 'attention' ? (
                    <InlineMessage as="span" tone="error" size="xs">
                      {formatPublishingContentStatus(item.status)}
                    </InlineMessage>
                  ) : (
                    <CardTime item={item} />
                  )}
                  <div className="ml-auto">{renderActions(item)}</div>
                </div>
              </Card>
            ))}
            {cards.length > limit && (
              <Button
                variant={ButtonVariant.GHOST}
                size={ButtonSize.SM}
                className="w-full"
                withWrapper={false}
                onClick={() =>
                  setLimits((current) => ({
                    ...current,
                    [key]: limit + ITEMS_PER_PAGE,
                  }))
                }
              >
                {board('showMore')}
              </Button>
            )}
          </section>
        );
      })}
    </div>
  );
}
