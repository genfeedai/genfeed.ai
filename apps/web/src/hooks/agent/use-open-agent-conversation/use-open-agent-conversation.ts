'use client';

import { useAgentDock } from '@contexts/ui/agent-dock-context';
import { useAgentChatStore } from '@genfeedai/agent';
import { useCallback } from 'react';

/** Opens the agent dock with a prompt waiting in the composer. */
export function useOpenAgentConversation(): (prompt: string) => void {
  const dock = useAgentDock();
  const seedComposer = useAgentChatStore((state) => state.seedComposer);

  return useCallback(
    (prompt: string) => {
      seedComposer(prompt);
      dock?.open();
    },
    [dock, seedComposer],
  );
}
