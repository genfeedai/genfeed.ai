import { useCallback, useRef, useState } from 'react';
import type { HeldReviewDecision } from '@/props/publishing/review-queue.props';
import { getPieceKey } from './components/review-piece.helpers';

/** How long a decision can be taken back. */
export const UNDO_WINDOW_MS = 6_000;
/** A second press this soon was meant for the piece that just left. */
export const DOUBLE_PRESS_MS = 600;

/**
 * Keeps a decision in the browser for a few seconds before it is sent. Nothing
 * can be published or refused from a decision that was undone, because the
 * server never hears of it. A new decision, or leaving the page, sends the one
 * that waits at once.
 */
export function useHeldDecision() {
  const [held, setHeld] = useState<HeldReviewDecision | null>(null);
  // Decided here but not answered by the server yet: out of the queue, so a
  // piece can never be decided twice.
  const [decidedKeys, setDecidedKeys] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const heldRef = useRef<HeldReviewDecision | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const decidedAtRef = useRef(Number.NEGATIVE_INFINITY);
  const unsentCountRef = useRef(0);
  const lastSendRef = useRef<Promise<void>>(Promise.resolve());

  const takeHeld = useCallback(() => {
    const current = heldRef.current;
    clearTimeout(timerRef.current);
    heldRef.current = null;
    setHeld(null);
    return current;
  }, []);

  const release = useCallback(({ pieces }: HeldReviewDecision) => {
    unsentCountRef.current -= 1;
    setDecidedKeys((current) => {
      const next = new Set(current);
      for (const piece of pieces) next.delete(getPieceKey(piece));
      return next;
    });
  }, []);

  const send = useCallback(
    (decision: HeldReviewDecision) => {
      // One at a time, in the order they were taken.
      lastSendRef.current = lastSendRef.current
        .then(decision.send)
        .finally(() => release(decision));
    },
    [release],
  );

  const sendHeld = useCallback(() => {
    const current = takeHeld();
    if (current) send(current);
  }, [send, takeHeld]);

  /** False when the press was the second half of a double press. */
  const decide = useCallback(
    (decision: HeldReviewDecision): boolean => {
      const now = Date.now();
      if (now - decidedAtRef.current < DOUBLE_PRESS_MS) return false;
      decidedAtRef.current = now;
      sendHeld();
      unsentCountRef.current += 1;
      setDecidedKeys(
        (current) => new Set([...current, ...decision.pieces.map(getPieceKey)]),
      );
      if (decision.isFinal) {
        send(decision);
        return true;
      }
      heldRef.current = decision;
      setHeld(decision);
      timerRef.current = setTimeout(sendHeld, UNDO_WINDOW_MS);
      return true;
    },
    [send, sendHeld],
  );

  const undo = useCallback((): HeldReviewDecision | null => {
    const current = takeHeld();
    if (current) release(current);
    return current;
  }, [release, takeHeld]);

  /** Goes on the page itself: leaving the page sends the waiting decision. */
  const pageRef = useCallback(
    (page: HTMLElement | null) => {
      if (!page) return;
      // A phone freezes a hidden page, so the decision goes out before that.
      const onVisibilityChange = () => {
        if (document.visibilityState === 'hidden') sendHeld();
      };
      const onBeforeUnload = (event: BeforeUnloadEvent) => {
        if (unsentCountRef.current === 0) return;
        sendHeld();
        event.preventDefault();
      };
      document.addEventListener('visibilitychange', onVisibilityChange);
      window.addEventListener('beforeunload', onBeforeUnload);
      return () => {
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.removeEventListener('beforeunload', onBeforeUnload);
        sendHeld();
      };
    },
    [sendHeld],
  );

  return { decidedKeys, decide, held, pageRef, undo };
}
