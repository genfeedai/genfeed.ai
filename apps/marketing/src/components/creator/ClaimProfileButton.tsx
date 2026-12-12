'use client';

import {
  fetchProfileClaimable,
  requestProfileClaim,
} from '@data/profile-claim';
import { ButtonVariant } from '@genfeedai/contracts';
import type { ClaimProfileButtonProps } from '@props/content/creator.props';
import { Button } from '@ui/primitives/button';
import { KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';

type ClaimStatus = 'hidden' | 'idle' | 'sending' | 'sent' | 'failed';

/**
 * "Claim this profile" on a profile Genfeed prepared for someone. It shows
 * only while the profile can be claimed, and emails the claim link to the
 * address the profile was prepared for, never to the visitor, so only that
 * person can take it.
 */
export default function ClaimProfileButton({
  brandId,
  className,
}: ClaimProfileButtonProps): React.ReactElement | null {
  const [status, setStatus] = useState<ClaimStatus>('hidden');

  // use-effect-audit: ignore abortable claimability read for a statically cached page
  useEffect(() => {
    const controller = new AbortController();
    async function load(): Promise<void> {
      try {
        if (await fetchProfileClaimable(brandId, controller.signal)) {
          setStatus('idle');
        }
      } catch {
        // A failed read keeps the button hidden; the profile is unaffected.
      }
    }
    void load();
    return () => controller.abort();
  }, [brandId]);

  async function claim(): Promise<void> {
    setStatus('sending');
    try {
      setStatus((await requestProfileClaim(brandId)) ? 'sent' : 'failed');
    } catch {
      setStatus('failed');
    }
  }

  if (status === 'hidden') return null;

  if (status === 'sent') {
    return (
      <p className="text-center text-sm text-foreground/80" role="status">
        Check your inbox. We emailed the claim link to the address this profile
        was prepared for.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {status === 'failed' ? (
        <p className="text-center text-sm text-foreground/60" role="alert">
          We could not send the link. Try again in a minute.
        </p>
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
