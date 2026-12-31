'use client';

import { useIsApproverMissing } from '@genfeedai/contexts/user/use-can-approve-posts/use-can-approve-posts';
import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
  PostStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  isRefusedSchedule,
  needsScheduleRecovery,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { isPostAwaitingReview } from '@helpers/content/post-review.helper';
import { publishRecovery } from '@helpers/publisher/publish-recovery.helper';
import CollectionList from '@ui/collection/CollectionList';
import CollectionSection from '@ui/collection/CollectionSection';
import { ListRow } from '@ui/lists/list-row/ListRow';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { type Notice, NoticeQueue } from '@ui/primitives/notice-queue';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import PostScheduleRecovery from './PostScheduleRecovery';

export interface PostDetailNeedsYouProps {
  post: IPost;
  isPublished: boolean;
  scheduleCheckedAt?: number;
  /** Approves a post a publish hold paused; the member's yes is the review. */
  onApproveHeld?: () => void;
  onOpenDraft?: (id: string) => void;
  onDelete?: () => void;
  isPublishing?: boolean;
  getPostHref?: (id: string) => string;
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
  isPaused?: boolean;
  message?: string;
  recovery?: ReturnType<typeof publishRecovery>;
}

interface NeedsYouItem {
  id: string;
  /** Why it needs the viewer, when the post recorded a reason. */
  detail?: string;
  /** The specific condition, e.g. "This post failed to publish." */
  message: string;
  /** A publish failure: shown as the shared destructive alert, never a plain row. */
  isFailure?: boolean;
  isActionDisabled?: boolean;
  action?: {
    label: string;
    href?: string;
    onClick?: () => void;
  };
}

/**
 * The post's own open work: it failed to publish, it is waiting on review, or
 * its scheduled time has already passed.
 */
export default function PostDetailNeedsYou({
  post,
  isPublished,
  scheduleCheckedAt = 0,
  onApproveHeld,
  onPublishNow,
  onOpenDraft,
  onDelete,
  isPublishing,
  getPostHref,
  onRetryPublish,
  onReviewHref,
  failedTargets,
  onRetryTarget,
  retryingTargetId,
  className,
}: PostDetailNeedsYouProps) {
  const translate = useTranslations('pages.posts.detail.needsYou');
  const translateApproval = useTranslations('common.postApproval');
  const isApproverMissing = useIsApproverMissing(post);
  const scheduledAt = post.scheduledDate
    ? new Date(post.scheduledDate).getTime()
    : Number.NaN;
  const [now, setNow] = useState(() => Date.now());
  const isRefused = isRefusedSchedule(
    post.targetExecutionState,
    post.targetError,
  );
  const isWaitingForConversion =
    post.targetExecutionState === TargetExecutionState.SCHEDULED &&
    post.isConvertingVideo;

  // use-effect-audit: ignore timer outside React
  useEffect(() => {
    if (
      isPublished ||
      (!isRefused &&
        post.targetExecutionState !== TargetExecutionState.FAILED) ||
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
  }, [isPublished, isRefused, post.targetExecutionState, scheduledAt]);

  // For SCHEDULED posts only a successful read after the grace period can
  // surface recovery. Refusals and failures already confirm a stop.
  const requiresRecovery = needsScheduleRecovery(post, scheduleCheckedAt);
  const showRecovery =
    !isPublished &&
    !isWaitingForConversion &&
    !!post.credentialId &&
    !!post.platform &&
    !!onOpenDraft &&
    !!onDelete &&
    requiresRecovery;
  const items = useMemo<NeedsYouItem[]>(() => {
    const results: NeedsYouItem[] = [];

    if (!showRecovery && isRefused && !isPublished) {
      results.push({
        id: 'stopped',
        isFailure: true,
        message: translate('stoppedTitle', {
          channel: formatPlatformLabel(post.platform) ?? post.platform ?? '',
        }),
        detail: post.targetError?.message,
      });
    } else if (
      !showRecovery &&
      post.status === PostStatus.FAILED &&
      onRetryPublish
    ) {
      const recovery = publishRecovery(post.targetError);
      results.push({
        action: recovery
          ? undefined
          : { label: translate('failedAction'), onClick: onRetryPublish },
        detail: post.targetError?.message?.trim() || undefined,
        id: 'failed',
        isFailure: true,
        message: translate(recovery ?? 'failedDescription'),
      });
    }

    const heldRules = (post.policyViolations ?? [])
      .map((violation) => violation.detail.trim())
      .filter((detail) => detail.length > 0);
    const reapprovalReason =
      post.targetError?.code === 'publish_reapproval_required'
        ? post.targetError.message
        : undefined;
    // A publish hold pauses the release and records the rules it broke on the
    // post; the member's approval here is what clears it. So does a pending
    // review of a paused post: Approvals takes drafts only.
    const isAwaitingReview = isPostAwaitingReview(post);
    const isApprovedHere =
      post.targetExecutionState === TargetExecutionState.PAUSED &&
      (Boolean(reapprovalReason) || heldRules.length > 0 || isAwaitingReview) &&
      onApproveHeld !== undefined &&
      !(isApproverMissing && heldRules.length === 0);
    if (isApprovedHere) {
      results.push({
        action: { label: translate('heldAction'), onClick: onApproveHeld },
        detail: heldRules.join(' '),
        id: 'held',
        isActionDisabled: isApproverMissing,
        message: [
          reapprovalReason ??
            translate(
              heldRules.length > 0
                ? 'heldDescription'
                : 'pendingReviewDescription',
            ),
          ...(isApproverMissing ? [translateApproval('approverOnly')] : []),
        ].join(' '),
      });
    }

    if (onRetryTarget) {
      for (const target of failedTargets ?? []) {
        results.push({
          action: target.isPaused
            ? { label: translate('openPost'), href: getPostHref?.(target.id) }
            : target.recovery
              ? undefined
              : {
                  label: translate('failedAction'),
                  onClick: () => onRetryTarget(target.id),
                },
          detail: target.recovery
            ? [target.message, translate(target.recovery)]
                .filter(Boolean)
                .join(' ')
            : target.message,
          id: `failed-target-${target.id}`,
          isActionDisabled: retryingTargetId === target.id,
          isFailure: true,
          message: translate('failedTargetDescription', {
            platform: formatPlatformLabel(target.platform) ?? target.platform,
          }),
        });
      }
    }

    if (isAwaitingReview && !isApprovedHere) {
      results.push({
        action: { href: onReviewHref, label: translate('pendingReviewAction') },
        id: 'pending-review',
        message: isApproverMissing
          ? [
              translate('pendingReviewDescription'),
              translateApproval('approverOnly'),
            ].join(' ')
          : translate('pendingReviewDescription'),
      });
    }

    // Advice only: the post still goes out on time.
    const found =
      post.qualityCheck?.state === 'found' ? post.qualityCheck.findings : [];
    if (!isPublished && found.length > 0) {
      results.push({
        detail: found.map((finding) => finding.message).join(' '),
        id: 'quality-check',
        message: translate('qualityCheckDescription'),
      });
    }

    const isOverdue =
      !isPublished &&
      post.targetExecutionState === TargetExecutionState.SCHEDULED &&
      requiresRecovery;
    if (!isWaitingForConversion && !showRecovery && isOverdue && onPublishNow) {
      results.push({
        action: { label: translate('overdueAction'), onClick: onPublishNow },
        id: 'overdue',
        message: translate('overdueDescription'),
      });
    }

    return results;
  }, [
    isApproverMissing,
    failedTargets,
    isRefused,
    showRecovery,
    getPostHref,
    isPublished,
    isWaitingForConversion,
    requiresRecovery,
    onApproveHeld,
    onPublishNow,
    onRetryPublish,
    onRetryTarget,
    onReviewHref,
    post,
    retryingTargetId,
    translate,
    translateApproval,
  ]);

  const renderAction = (item: NeedsYouItem) =>
    !item.action ? null : item.action.href ? (
      <Button asChild size={ButtonSize.SM} variant={ButtonVariant.SECONDARY}>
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
    );

  const renderItem = (item: NeedsYouItem) =>
    item.isFailure ? (
      <Alert
        data-testid={`post-needs-you-row-${item.id}`}
        variant="destructive"
      >
        <AlertTitle>{item.message}</AlertTitle>
        {item.detail ? (
          <AlertDescription className="break-words">
            {item.detail}
          </AlertDescription>
        ) : null}
        {item.action ? <AlertActions>{renderAction(item)}</AlertActions> : null}
      </Alert>
    ) : (
      <CollectionList>
        <ListRow
          data-testid={`post-needs-you-row-${item.id}`}
          description={item.detail}
          title={<span className="whitespace-normal">{item.message}</span>}
          trailing={renderAction(item)}
        />
      </CollectionList>
    );

  // One at a time, a stopped post first, then failures, then the rest.
  const notices: Notice[] = [
    ...items.filter((item) => item.isFailure),
    ...items.filter((item) => !item.isFailure),
  ].map((item) => ({ content: renderItem(item), id: item.id }));
  if (showRecovery) {
    notices.unshift({
      content: (
        <PostScheduleRecovery
          key={post.id}
          post={post}
          isFuture={
            post.targetExecutionState !== TargetExecutionState.SCHEDULED &&
            scheduledAt > now
          }
          isPublishing={isPublishing}
          onOpenDraft={onOpenDraft}
          onDelete={onDelete}
          onPublish={
            post.targetExecutionState === TargetExecutionState.FAILED
              ? onRetryPublish
              : onPublishNow
          }
        />
      ),
      id: 'recovery',
    });
  }

  return (
    <CollectionSection
      className={className}
      itemCount={notices.length}
      title={translate('title')}
    >
      <NoticeQueue key={post.id} notices={notices} />
    </CollectionSection>
  );
}
