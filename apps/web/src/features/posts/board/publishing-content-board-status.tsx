'use client';

import { formatPlatformLabel } from '@genfeedai/contracts';
import { Badge } from '@ui/primitives/badge';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import {
  publishingBoardCardStatus,
  publishingBoardFailure,
  publishingBoardOutcome,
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
        className="line-clamp-2 min-w-24 flex-1"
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
      <Badge variant="outline">
        {providerDraftLabel(sharedPlatform(item))}
      </Badge>
    );
  }

  const status = publishingBoardCardStatus(item, column);
  // The channel counts on the card already say "partially".
  if (
    !status ||
    (status === 'partially-published' && publishingBoardOutcome(item))
  ) {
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
  const label = labels.get(status) ?? formatPublishingContentStatus(status);
  if (status === 'paused') {
    return <Badge status="paused">{label}</Badge>;
  }
  return status === 'publishing' || status === 'processing' ? (
    <Badge status="running">{label}</Badge>
  ) : (
    <Badge variant="outline">{label}</Badge>
  );
}
