import type { IDesktopWorkspace } from '@genfeedai/contracts/desktop';

export interface AgentBrandHubPanelProps {
  onOpenThread: (threadId: string) => void;
}

export interface DesktopWorkspaceBridge {
  workspace?: {
    getState?: () => Promise<{
      activeWorkspaceId: string | null;
      workspaces: IDesktopWorkspace[];
    }>;
    openFolder?: () => Promise<unknown>;
  };
}
