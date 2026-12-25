'use client';

import type { TargetExecutionState } from '@genfeedai/contracts';
import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';
import RemovedPostBadge from '@/features/posts/shared/RemovedPostBadge';
import {
  badgeVariantForTone,
  targetStateBadge,
} from '@/features/posts/shared/release-status.helpers';
import { useProviderDraftLabel } from '@/features/posts/shared/use-provider-draft-label';

interface ReleaseTargetStateBadgeProps {
  className?: string;
  executionState: TargetExecutionState;
  /** The target is scheduled but still waits for its converted video. */
  isConvertingVideo?: boolean;
  /** The target reads `published` but the provider holds it as a draft. */
  isProviderDraft?: boolean;
  platform?: string | null;
  /** When its network was found to no longer have the post. */
  removedFromPlatformAt?: string | null;
}

/**
 * Where one channel target stands. A draft the provider holds is stored as
 * `published`, so it reads as a draft there, never as Published. A post its
 * network no longer has reads as removed.
 */
export default function ReleaseTargetStateBadge({
  className,
  executionState,
  isConvertingVideo = false,
  isProviderDraft = false,
  platform,
  removedFromPlatformAt,
}: ReleaseTargetStateBadgeProps) {
  const providerDraftLabel = useProviderDraftLabel();
  const translateVideo = useTranslations('ui.channelVideo');

  if (isProviderDraft) {
    return (
      <Badge className={className} variant="info">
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

  if (isConvertingVideo) {
    return (
      <Badge className={className} variant="info">
        {translateVideo('convertingBadge')}
      </Badge>
    );
  }

  const badge = targetStateBadge(executionState);
  return (
    <Badge className={className} variant={badgeVariantForTone(badge.tone)}>
      {badge.label}
    </Badge>
  );
}
