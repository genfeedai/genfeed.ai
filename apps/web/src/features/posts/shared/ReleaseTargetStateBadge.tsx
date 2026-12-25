'use client';

import type { TargetExecutionState } from '@genfeedai/contracts';
import { Badge } from '@ui/primitives/badge';
import { useTranslations } from 'next-intl';
import {
  badgeVariantForTone,
  targetStateBadge,
} from '@/features/posts/shared/release-status.helpers';
import { useProviderDraftLabel } from '@/features/posts/shared/use-provider-draft-label';
import { useRemovedFromPlatformLabel } from '@/features/posts/shared/use-removed-from-platform-label';

interface ReleaseTargetStateBadgeProps {
  className?: string;
  executionState: TargetExecutionState;
  /** The target is scheduled but still waits for its converted video. */
  isConvertingVideo?: boolean;
  /** The target reads `published` but the provider holds it as a draft. */
  isProviderDraft?: boolean;
  /** The post went out, but its network no longer has it. */
  isRemovedFromPlatform?: boolean;
  platform?: string | null;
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
  isRemovedFromPlatform = false,
  platform,
}: ReleaseTargetStateBadgeProps) {
  const providerDraftLabel = useProviderDraftLabel();
  const translateVideo = useTranslations('ui.channelVideo');
  const removedLabel = useRemovedFromPlatformLabel();

  if (isProviderDraft) {
    return (
      <Badge className={className} variant="info">
        {providerDraftLabel(platform)}
      </Badge>
    );
  }

  if (isRemovedFromPlatform) {
    return (
      <Badge className={className} variant="warning">
        {removedLabel(platform)}
      </Badge>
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
