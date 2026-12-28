'use client';

import { formatPlatformLabel } from '@genfeedai/contracts';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import {
  publishingBoardCardStatus,
  publishingBoardFailure,
} from '@/features/posts/board/publishing-content-board.helpers';
import {
  formatPublishingContentStatus,
  sharedPlatform,
} from '@/features/posts/library/publishing-content-library.helpers';
import type { PublishingContentBoardCardProps } from '@/features/posts/props/publishing-content-board.props';
import { useProviderDraftLabel } from '@/features/posts/shared/use-provider-draft-label';

/**
 * What a card adds to its column: why it needs its owner, or the status the
 * column title does not say. A status without a translation shows its own name.
 */
export default function PublishingContentBoardStatus({
  column,
  item,
}: Pick<PublishingContentBoardCardProps, 'column' | 'item'>) {
  const translate = useTranslations('pages.posts.board');
  const providerDraftLabel = useProviderDraftLabel();

  if (column === 'attention') {
    const { message, platform, recovery } = publishingBoardFailure(item);
    const reason = recovery
      ? translate(`reasons.${recovery}`, {
          platform: formatPlatformLabel(platform) ?? platform,
        })
      : message
        ? translate('reasons.failedWith', { message })
        : translate('reasons.failed');
    return (
      <InlineMessage
        as="span"
        className="line-clamp-2 min-w-0 flex-1"
        role="none"
        size="xs"
        title={reason}
        tone="error"
      >
        {reason}
      </InlineMessage>
    );
  }

  if (item.isProviderDraft) {
    return (
      <InlineMessage as="span" role="none" size="xs" tone="muted">
        {providerDraftLabel(sharedPlatform(item))}
      </InlineMessage>
    );
  }

  const status = publishingBoardCardStatus(item, column);
  if (!status) {
    return null;
  }
  const labels = new Map([
    ['approved', translate('statuses.approved')],
    ['partially-published', translate('statuses.partiallyPublished')],
    ['paused', translate('statuses.paused')],
    ['pending', translate('statuses.pending')],
    ['private', translate('statuses.private')],
    ['processing', translate('statuses.processing')],
    ['proposed', translate('statuses.proposed')],
    ['publishing', translate('statuses.publishing')],
    ['queued', translate('statuses.queued')],
    ['ready_for_review', translate('statuses.readyForReview')],
    ['unlisted', translate('statuses.unlisted')],
    ['archived', translate('statuses.archived')],
  ]);
  return (
    <InlineMessage
      as="span"
      role="none"
      size="xs"
      tone={status === 'paused' ? 'warning' : 'muted'}
    >
      {labels.get(status) ?? formatPublishingContentStatus(status)}
    </InlineMessage>
  );
}
