'use client';

import { requestProfileClaim } from '@data/profile-claim';
import { ButtonVariant } from '@genfeedai/contracts';
import type { ClaimProfileButtonProps } from '@props/content/creator.props';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { KeyRound } from 'lucide-react';
import { useState } from 'react';

type ClaimStatus = 'idle' | 'sending' | 'sent' | 'failed';

/**
 * "Claim this profile" on a profile Genfeed prepared for someone. The header
 * renders it only while the profile can be claimed. It emails the claim link to the
 * address the profile was prepared for, never to the visitor, so only that
 * person can take it.
 */
export default function ClaimProfileButton({
  brandId,
  className,
}: ClaimProfileButtonProps): React.ReactElement {
  const [status, setStatus] = useState<ClaimStatus>('idle');

  async function claim(): Promise<void> {
    setStatus('sending');
    try {
      setStatus((await requestProfileClaim(brandId)) ? 'sent' : 'failed');
    } catch {
      setStatus('failed');
    }
  }

  if (status === 'sent') {
    return (
      <InlineMessage className="text-center" tone="muted">
        Check your inbox. We emailed the claim link to the address this profile
        was prepared for.
      </InlineMessage>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {status === 'failed' ? (
        <InlineMessage className="text-center" role="alert" tone="muted">
          We could not send the link. Try again in a minute.
        </InlineMessage>
      ) : null}
      <Button
        className={className}
        isDisabled={status === 'sending'}
        onClick={() => void claim()}
        variant={ButtonVariant.SECONDARY}
      >
        <KeyRound aria-hidden="true" className="size-4" />
        Claim this profile
      </Button>
    </div>
  );
}
