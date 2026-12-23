'use client';

import { useEffect, useEffectEvent } from 'react';
import { useCommandPalette } from '@/hooks/ui/use-command-palette/use-command-palette';
import { useSignedOutAccount } from './signed-out-account.context';

/** Search (its button and ⌘K) looks through an account, so it leads to one. */
export default function SignedOutSearch() {
  const { close, state } = useCommandPalette();
  const { onSignIn } = useSignedOutAccount();
  const signInInstead = useEffectEvent(() => {
    close();
    onSignIn();
  });

  // use-effect-audit: ignore the shared provider owns the button and shortcut; opening is only visible as its state
  useEffect(() => {
    if (state.isOpen) {
      signInInstead();
    }
  }, [state.isOpen]);

  return null;
}
