'use client';

import {
  readDesktopWorkspaceFolder,
  subscribeDesktopWorkspaceFolder,
  writeDesktopWorkspaceFolder,
} from '@genfeedai/agent/utils/desktop-workspace-folder.util';
import { useSyncExternalStore } from 'react';

export interface DesktopWorkspaceFolderState {
  folder: string | null;
  setFolder: (folder: string | null) => void;
}

/** The project folder chosen for local agent work (Desktop only). */
export function useDesktopWorkspaceFolder(): DesktopWorkspaceFolderState {
  const folder = useSyncExternalStore(
    subscribeDesktopWorkspaceFolder,
    readDesktopWorkspaceFolder,
    () => null,
  );

  return { folder, setFolder: writeDesktopWorkspaceFolder };
}
