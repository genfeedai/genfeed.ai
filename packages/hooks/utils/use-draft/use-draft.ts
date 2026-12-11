'use client';

import { type Dispatch, type SetStateAction, useState } from 'react';

/**
 * Local copy of a saved value for a form that edits it.
 *
 * The copy starts from `saved` and follows it only when `identity` changes (a
 * different record opens, or the record finishes loading and the identity goes
 * from `null` to its id). After that the copy is the truth: a save response, a
 * refetch or a window-focus refresh that brings a new `saved` never rewrites
 * what is being typed, so the caret and the text stay where the person left
 * them. `reset` puts the saved value back on purpose (Cancel, Discard).
 *
 * Pass `null` as `identity` while nothing is loaded; the copy then keeps
 * `saved` (the empty fallback) and takes the real value when the identity
 * appears.
 */
export function useDraft<T>(
  saved: T,
  identity: string | number | null = null,
): [T, Dispatch<SetStateAction<T>>, () => void] {
  const [draft, setDraft] = useState<T>(saved);
  const [seenIdentity, setSeenIdentity] = useState(identity);

  if (!Object.is(seenIdentity, identity)) {
    setSeenIdentity(identity);
    setDraft(saved);
  }

  return [draft, setDraft, () => setDraft(saved)];
}
