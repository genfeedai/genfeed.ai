'use client';

import { createContext, use } from 'react';
import type { SignedOutThreadContextValue } from './props/signed-out-start.props';

/** What a visitor wrote so far. The shell holds it, so it outlives a page. */
export const SignedOutThreadContext =
  createContext<SignedOutThreadContextValue | null>(null);

export function useSignedOutThread(): SignedOutThreadContextValue {
  const thread = use(SignedOutThreadContext);
  if (!thread) {
    throw new Error('useSignedOutThread needs a SignedOutThreadContext');
  }
  return thread;
}
