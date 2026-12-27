import { create } from 'zustand';

interface DesktopBrowserPanelState {
  /** The conversation whose agent started using the browser last. */
  agentThreadId: string | null;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  showForAgent: (agentThreadId: string) => void;
}

export const useDesktopBrowserPanelStore = create<DesktopBrowserPanelState>(
  (set) => ({
    agentThreadId: null,
    isOpen: false,
    setIsOpen: (isOpen) => set({ agentThreadId: null, isOpen }),
    showForAgent: (agentThreadId) => set({ agentThreadId }),
  }),
);

/** Open because the user opened it, or because this conversation's agent uses it. */
export function useIsDesktopBrowserOpen(threadId: string | undefined): boolean {
  return useDesktopBrowserPanelStore(
    ({ agentThreadId, isOpen }) =>
      isOpen || (agentThreadId !== null && agentThreadId === threadId),
  );
}
