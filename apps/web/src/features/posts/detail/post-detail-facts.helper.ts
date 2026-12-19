import { TargetExecutionState } from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { formatShortDate } from '@genfeedai/helpers/formatting/date/short-date.helper';
import type { RecordFact } from '@genfeedai/props/ui/record-detail/record-fact-line.props';
import { getPostsPlatformLabel } from '@helpers/content/posts.helper';
import { getBrowserTimezone } from '@helpers/formatting/timezone/timezone.helper';

function declaredPostTimezone(
  timezone: string | null | undefined,
): string | undefined {
  const declared = timezone?.trim();
  if (!declared) {
    return undefined;
  }

  try {
    Intl.DateTimeFormat('en-US', { timeZone: declared });
    return declared;
  } catch {
    return undefined;
  }
}

function formatPostStatus(status: string): string {
  return status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();
}

/**
 * The post's own known facts for the record detail fact line (#5483). Empty
 * fields are left `undefined` — `RecordFactLine` omits them rather than
 * showing a placeholder. `providerDraftLabel` replaces the status of a draft
 * the provider holds, which is stored as published but is not a live post.
 */
export function buildPostDetailFacts(
  post: IPost,
  isPublished: boolean,
  providerDraftLabel?: string,
): RecordFact[] {
  const paused = post.targetExecutionState === TargetExecutionState.PAUSED;
  const isLive = isPublished && !providerDraftLabel;
  const scheduledOrPublishedAt = isLive
    ? post.publicationDate
    : post.scheduledDate;
  const timeZone = declaredPostTimezone(post.timezone) ?? getBrowserTimezone();

  return [
    {
      id: 'platform',
      label: 'Platform',
      value: post.platform ? getPostsPlatformLabel(post.platform) : undefined,
    },
    {
      id: 'status',
      label: 'Status',
      value:
        providerDraftLabel ??
        (paused
          ? 'Paused'
          : post.status
            ? formatPostStatus(post.status)
            : undefined),
    },
    {
      id: 'when',
      label: isLive ? 'Published' : paused ? 'Planned' : 'Scheduled',
      value: scheduledOrPublishedAt
        ? formatShortDate(scheduledOrPublishedAt, { timeZone })
        : undefined,
    },
    {
      id: 'category',
      label: 'Category',
      value: post.category,
    },
    {
      id: 'seoScore',
      label: 'SEO score',
      value: typeof post.seoScore === 'number' ? post.seoScore : undefined,
    },
    {
      id: 'views',
      label: 'Views',
      value:
        isLive && typeof post.totalViews === 'number'
          ? post.totalViews
          : undefined,
    },
  ];
}
