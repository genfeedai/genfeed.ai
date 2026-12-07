'use client';

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from 'react';

export type ShellPanelToggle = {
  /** The panel is shut, so the control opens it. */
  isCollapsed: boolean;
  collapseLabel: string;
  expandLabel: string;
  onToggle: () => void;
};

type RegisterShellPanelToggle = (toggle: ShellPanelToggle | null) => void;

// Two contexts, so the page that registers a toggle does not re-render each
// time the registered toggle changes: only the top bar reads the value.
const ShellPanelToggleContext = createContext<ShellPanelToggle | null>(null);
const RegisterShellPanelToggleContext =
  createContext<RegisterShellPanelToggle | null>(null);

/**
 * Lets a page hand the shell's top bar one toggle for the side panel it owns,
 * such as the Agent's Threads column, when the page has no module menu to
 * toggle. The top bar draws it where the menu toggle sits.
 */
export function ShellPanelToggleProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [toggle, register] = useState<ShellPanelToggle | null>(null);

  return (
    <RegisterShellPanelToggleContext.Provider value={register}>
      <ShellPanelToggleContext.Provider value={toggle}>
        {children}
      </ShellPanelToggleContext.Provider>
    </RegisterShellPanelToggleContext.Provider>
  );
}

/** The toggle the open page registered, for the top bar to draw. */
export function useShellPanelToggle(): ShellPanelToggle | null {
  return useContext(ShellPanelToggleContext);
}

/**
 * Registers the page's panel toggle while it is mounted. Pass `null` when the
 * page has no panel to toggle right now. Memoize the object: a new one each
 * render re-registers.
 */
export function useRegisterShellPanelToggle(
  toggle: ShellPanelToggle | null,
): void {
  const register = useContext(RegisterShellPanelToggleContext);

  // use-effect-audit: ignore registers the page's toggle with the shell top bar
  useEffect(() => {
    register?.(toggle);
    return () => register?.(null);
  }, [register, toggle]);
}
