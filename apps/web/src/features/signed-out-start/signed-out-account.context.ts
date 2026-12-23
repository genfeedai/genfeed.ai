'use client';

import { createContext, use } from 'react';
import type { SignedOutAccountContextValue } from './props/signed-out-start.props';

/** The ways into an account, for the parts the app shell renders itself. */
export const SignedOutAccountContext =
  createContext<SignedOutAccountContextValue | null>(null);

export function useSignedOutAccount(): SignedOutAccountContextValue {
  const account = use(SignedOutAccountContext);
  if (!account) {
    throw new Error('useSignedOutAccount needs a SignedOutAccountContext');
  }
  return account;
}
