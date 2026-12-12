'use client';

import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import Link from 'next/link';
import type { SubscriptionRequiredStateProps } from '@/features/workflows/props/subscription-guard.props';

/** A denied feature's body; page navigation and help remain in the shell. */
export default function SubscriptionRequiredState({
  message,
  manageHref,
  manageLabel,
}: SubscriptionRequiredStateProps) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-center">
      <InlineMessage className="max-w-lg" role="alert" tone="muted">
        {message}
      </InlineMessage>
      <Button asChild>
        <Link href={manageHref}>{manageLabel}</Link>
      </Button>
    </div>
  );
}
