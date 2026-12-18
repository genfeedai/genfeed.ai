'use client';

import type { TargetExecutionState } from '@genfeedai/contracts';
import { Badge } from '@ui/primitives/badge';
import {
  badgeVariantForTone,
  targetStateBadge,
} from '@/features/posts/shared/release-status.helpers';
import { useProviderDraftLabel } from '@/features/posts/shared/use-provider-draft-label';

interface ReleaseTargetStateBadgeProps {
  className?: string;
  executionState: TargetExecutionState;
  /** The target reads `published` but the provider holds it as a draft. */
  isProviderDraft?: boolean;
  platform?: string | null;
}

/**
 * Where one channel target stands. A draft the provider holds is stored as
 * `published`, so it reads as a draft there, never as Published.
 */
export default function ReleaseTargetStateBadge({
  className,
  executionState,
  isProviderDraft = false,
  platform,
}: ReleaseTargetStateBadgeProps) {
  const providerDraftLabel = useProviderDraftLabel();

  if (isProviderDraft) {
    return (
      <Badge className={className} variant="info">
        {providerDraftLabel(platform)}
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
