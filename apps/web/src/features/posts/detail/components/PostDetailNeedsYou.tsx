'use client';

import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
  PostStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { isPostAwaitingReview } from '@helpers/content/post-review.helper';
import CollectionList from '@ui/collection/CollectionList';
import CollectionSection from '@ui/collection/CollectionSection';
import { ListRow } from '@ui/lists/list-row/ListRow';
import { Button } from '@ui/primitives/button';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';

export interface PostDetailNeedsYouProps {
  post: IPost;
  isPublished: boolean;
  /** Approves a post a publish hold paused; the member's yes is the review. */
  onApproveHeld?: () => void;
  onPublishNow?: () => void;
  /** Re-arms a failed post; a failed post cannot be published again as new. */
  onRetryPublish?: () => void;
  onReviewHref: string;
  /** Other channels of this post's release that failed to publish. */
  failedTargets?: PostDetailFailedTarget[];
  onRetryTarget?: (targetId: string) => void;
  retryingTargetId?: string | null;
  className?: string;
}

interface PostDetailFailedTarget {
  id: string;
  platform: string;
  message?: string;
}

interface NeedsYouItem {
  id: string;
  /** Why it needs the viewer, when the post recorded a reason. */
  detail?: string;
  /** The specific condition, e.g. "This post failed to publish." */
  message: string;
  isActionDisabled?: boolean;
  action: {
    label: string;
    href?: string;
    onClick?: () => void;
  };
}

/**
 * The post's own open work: it failed to publish, it is waiting on review, or
 * its scheduled time has already passed. Reuses the post already loaded for
 * the page — no new query (#5483 non-goal: new data).
 */
export default function PostDetailNeedsYou({
  post,
  isPublished,
  onApproveHeld,
  onPublishNow,
  onRetryPublish,
  onReviewHref,
  failedTargets,
  onRetryTarget,
  retryingTargetId,
  className,
}: PostDetailNeedsYouProps) {
  const translate = useTranslations('pages.posts.detail.needsYou');
  const scheduledAt = post.scheduledDate
    ? new Date(post.scheduledDate).getTime()
    : Number.NaN;
  const [now, setNow] = useState(() => Date.now());

  // use-effect-audit: ignore timer outside React
  useEffect(() => {
    if (
      isPublished ||
      post.targetExecutionState !== TargetExecutionState.SCHEDULED ||
      !Number.isFinite(scheduledAt)
    ) {
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      const currentTime = Date.now();
      setNow(currentTime);
      if (scheduledAt >= currentTime) {
        timer = setTimeout(
          refresh,
          Math.min(scheduledAt - currentTime + 1, 2_147_483_647),
        );
      }
    };
    refresh();
    return () => clearTimeout(timer);
  }, [isPublished, post.targetExecutionState, scheduledAt]);

  const items = useMemo<NeedsYouItem[]>(() => {
    const results: NeedsYouItem[] = [];

    if (post.status === PostStatus.FAILED && onRetryPublish) {
      results.push({
        action: { label: translate('failedAction'), onClick: onRetryPublish },
        detail: post.targetError?.message?.trim() || undefined,
        id: 'failed',
        message: translate('failedDescription'),
      });
    }

    const heldRules = (post.policyViolations ?? [])
      .map((violation) => violation.detail.trim())
      .filter((detail) => detail.length > 0);
    // A publish hold pauses the release and records the rules it broke on the
    // post; the member's approval here is what clears it.
    if (
      post.targetExecutionState === TargetExecutionState.PAUSED &&
      heldRules.length > 0 &&
      onApproveHeld
    ) {
      results.push({
        action: { label: translate('heldAction'), onClick: onApproveHeld },
        detail: heldRules.join(' '),
        id: 'held',
        message: translate('heldDescription'),
      });
    }

    if (onRetryTarget) {
      for (const target of failedTargets ?? []) {
        results.push({
          action: {
            label: translate('failedAction'),
            onClick: () => onRetryTarget(target.id),
          },
          detail: target.message,
          id: `failed-target-${target.id}`,
          isActionDisabled: retryingTargetId === target.id,
          message: translate('failedTargetDescription', {
            platform: formatPlatformLabel(target.platform) ?? target.platform,
          }),
        });
      }
    }

    if (isPostAwaitingReview(post)) {
      results.push({
        action: { href: onReviewHref, label: translate('pendingReviewAction') },
        id: 'pending-review',
        message: translate('pendingReviewDescription'),
      });
    }

    const isOverdue =
      !isPublished &&
      post.targetExecutionState === TargetExecutionState.SCHEDULED &&
      Boolean(post.scheduledDate) &&
      scheduledAt < now;
    if (isOverdue && onPublishNow) {
      results.push({
        action: { label: translate('overdueAction'), onClick: onPublishNow },
        id: 'overdue',
        message: translate('overdueDescription'),
      });
    }

    return results;
  }, [
    failedTargets,
    isPublished,
    now,
    onApproveHeld,
    onPublishNow,
    onRetryPublish,
    onRetryTarget,
    onReviewHref,
    post,
    retryingTargetId,
    scheduledAt,
    translate,
  ]);

  return (
    <CollectionSection
      className={className}
      itemCount={items.length}
      title={translate('title')}
    >
      <CollectionList>
        {items.map((item) => (
          <ListRow
            data-testid={`post-needs-you-row-${item.id}`}
            description={item.detail}
            key={item.id}
            title={item.message}
            trailing={
              item.action.href ? (
                <Button
                  asChild
                  size={ButtonSize.SM}
                  variant={ButtonVariant.SECONDARY}
                >
                  <Link href={item.action.href}>{item.action.label}</Link>
                </Button>
              ) : (
                <Button
                  isDisabled={item.isActionDisabled}
                  label={item.action.label}
                  onClick={item.action.onClick}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.SECONDARY}
                />
              )
            }
          />
        ))}
      </CollectionList>
    </CollectionSection>
  );
}
