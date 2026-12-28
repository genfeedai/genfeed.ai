'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useCallback, useMemo } from 'react';
import { buildAgentThreadHref } from '@/lib/navigation/operator-shell';

interface UseAgentFullPageInput {
  activeHref: (href: string) => string;
  /** The thread the full page would open, if any. */
  destinationThreadId: string | null;
  /** Where the shell records that the next transition returns to the conversation. */
  pendingTransitionRef: { current: unknown };
  push: (href: string) => void;
}

/** The hand-off from the sidebar to the full-page Agent app. */
export function useAgentFullPage({
  activeHref,
  destinationThreadId,
  pendingTransitionRef,
  push,
}: UseAgentFullPageInput): { openFullConversation: () => void } {
  // Brand-scoped full agent surface: keeps the selected brand in the URL so
  // the expanded conversation does not lose topbar/brand context.
  const fullConversationHref = useMemo(
    () =>
      activeHref(
        destinationThreadId
          ? buildAgentThreadHref(destinationThreadId)
          : APP_ROUTES.AGENT.NEW,
      ),
    [activeHref, destinationThreadId],
  );
  const openFullConversation = useCallback(() => {
    pendingTransitionRef.current = 'conversation_return';
    push(fullConversationHref);
  }, [fullConversationHref, pendingTransitionRef, push]);

  return { openFullConversation };
}
