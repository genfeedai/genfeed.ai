'use client';

import { ButtonSize, ButtonVariant, CardEmptySize } from '@genfeedai/contracts';
import BuyerOnly from '@ui/billing/buyer-only/BuyerOnly';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import type { SubscriptionRequiredStateProps } from '@/features/workflows/props/subscription-guard.props';

/** A denied feature's body; page navigation and help remain in the shell. */
export default function SubscriptionRequiredState({
  message,
  manageHref,
  manageLabel,
}: SubscriptionRequiredStateProps) {
  return (
    <EmptyState
      actions={
        <BuyerOnly>
          <Button asChild size={ButtonSize.SM} variant={ButtonVariant.DEFAULT}>
            <Link href={manageHref}>{manageLabel}</Link>
          </Button>
        </BuyerOnly>
      }
      className="mx-auto max-w-2xl"
      description={
        <InlineMessage as="span" role="alert" size="xs" tone="muted">
          {message}
        </InlineMessage>
      }
      icon={Lock}
      preview="tiles"
      size={CardEmptySize.LG}
    />
  );
}
