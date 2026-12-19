'use client';

import { useCallback } from 'react';
import { useOutputContextOpen } from '@/components/workspace-shell/use-output-context-open';
import { useCreativeToolPanel } from './use-creative-tool-panel';

/**
 * The Context pane of a split page. A creative tool opened from the
 * conversation takes the pane, so hiding the pane closes the tool too.
 */
export function useConversationContextPane(
  ...args: Parameters<typeof useOutputContextOpen>
) {
  const [isPaneOpen, setIsPaneOpen] = useOutputContextOpen(...args);
  const { close, project } = useCreativeToolPanel();
  const isCreativeToolOpen = Boolean(project);

  const setIsOutputContextOpen = useCallback(
    (isOpen: boolean) => {
      if (!isOpen && isCreativeToolOpen) {
        close();
      }
      setIsPaneOpen(isOpen);
    },
    [close, isCreativeToolOpen, setIsPaneOpen],
  );

  return {
    isCreativeToolOpen,
    isOutputContextOpen: isPaneOpen || isCreativeToolOpen,
    setIsOutputContextOpen,
  };
}
