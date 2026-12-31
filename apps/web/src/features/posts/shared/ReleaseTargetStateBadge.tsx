'use client';

import type { TargetExecutionState } from '@genfeedai/contracts';
import { needsLiveCheck } from '@genfeedai/contracts/constants';
import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';
import RemovedPostBadge from '@/features/posts/shared/RemovedPostBadge';
import {
  badgeVariantForTone,
  targetStateBadge,
} from '@/features/posts/shared/release-status.helpers';
import UnreachablePostBadge from '@/features/posts/shared/UnreachablePostBadge';
import { useProviderDraftLabel } from '@/features/posts/shared/use-provider-draft-label';

interface ReleaseTargetStateBadgeProps {
  analyticsFailureCount?: number;
  className?: string;
  executionState: TargetExecutionState;
  /** The target is scheduled but still waits for its converted video. */
  isConvertingVideo?: boolean;
  /** The target reads `published` but the provider holds it as a draft. */
  isProviderDraft?: boolean;
  /** Lets the owner say whether an unreadable post still exists. */
  onAnswerLiveCheck?: (isLive: boolean) => Promise<boolean>;
  platform?: string | null;
  /** When its network was found to no longer have the post. */
  removedFromPlatformAt?: string | null;
  url?: string | null;
}

/**
 * Where one channel target stands. A draft the provider holds is stored as
 * `published`, so it reads as a draft there, never as Published. A post its
 * network no longer has reads as removed, and one Genfeed could not read for
 * days asks its owner.
 */
export default function ReleaseTargetStateBadge({
  analyticsFailureCount,
  className,
  executionState,
  isConvertingVideo = false,
  isProviderDraft = false,
  onAnswerLiveCheck,
  platform,
  removedFromPlatformAt,
  url,
}: ReleaseTargetStateBadgeProps) {
  const providerDraftLabel = useProviderDraftLabel();
  const translateVideo = useTranslations('ui.channelVideo');

  if (isProviderDraft) {
    return (
      <Badge shape="text" className={className} variant="info">
        {providerDraftLabel(platform)}
      </Badge>
    );
  }

  if (removedFromPlatformAt) {
    return (
      <RemovedPostBadge
        className={className}
        platform={platform}
        removedAt={removedFromPlatformAt}
      />
    );
  }

  if (needsLiveCheck({ analyticsFailureCount })) {
    return (
      <UnreachablePostBadge
        className={className}
        onAnswer={onAnswerLiveCheck}
        platform={platform}
        url={url}
      />
    );
  }

  if (isConvertingVideo) {
    return (
      <Badge shape="text" className={className} variant="info">
        {translateVideo('convertingBadge')}
      </Badge>
    );
  }

  const badge = targetStateBadge(executionState);
  return (
    <Badge
      shape="text"
      className={className}
      variant={badgeVariantForTone(badge.tone)}
    >
      {badge.label}
    </Badge>
  );
}
