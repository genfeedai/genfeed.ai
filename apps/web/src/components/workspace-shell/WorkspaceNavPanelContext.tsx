'use client';

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';
import { useSidebarClose } from '@/components/shell/app-sidebar/sidebar-close.context';
import type { WorkspaceNavPanelPortalTarget } from '@/components/workspace-shell/props/workspace-nav-panel.props';

type WorkspaceNavPanelContextValue = {
  readonly portalTargets: readonly WorkspaceNavPanelPortalTarget[];
  readonly registerPortalTarget: (
    element: HTMLElement,
    onClose?: () => void,
  ) => () => void;
};

const WorkspaceNavPanelContext =
  createContext<WorkspaceNavPanelContextValue | null>(null);

/**
 * Shares the module-owned nav-column portal between the protected layout and
 * its routed surface. The sidebar is a sibling of the page canvas, so the
 * target has to live above both.
 *
 * Desktop and mobile shells mount separate targets. Track both so a hidden
 * mobile target cannot steal the visible desktop conversation list.
 */
export function WorkspaceNavPanelProvider({
  children,
}: {
  readonly children: ReactNode;
}) {
  const [portalTargets, setPortalTargets] = useState<
    readonly WorkspaceNavPanelPortalTarget[]
  >([]);
  const registerPortalTarget = useCallback(
    (element: HTMLElement, onClose?: () => void) => {
      setPortalTargets((previous) => [
        ...previous.filter((entry) => entry.element !== element),
        { element, onClose },
      ]);
      return () =>
        setPortalTargets((previous) =>
          previous.filter((entry) => entry.element !== element),
        );
    },
    [],
  );
  const value = useMemo(
    () => ({ portalTargets, registerPortalTarget }),
    [portalTargets, registerPortalTarget],
  );

  return (
    <WorkspaceNavPanelContext.Provider value={value}>
      {children}
    </WorkspaceNavPanelContext.Provider>
  );
}

export function useWorkspaceNavPanel(): WorkspaceNavPanelContextValue | null {
  return useContext(WorkspaceNavPanelContext);
}

export function WorkspaceNavPanelTarget() {
  const register = useWorkspaceNavPanel()?.registerPortalTarget;
  const onClose = useSidebarClose();
  const ref = useCallback(
    (element: HTMLDivElement | null) => {
      if (element && register) return register(element, onClose);
    },
    [onClose, register],
  );
  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-testid="messages-nav-panel"
      ref={ref}
    />
  );
}
