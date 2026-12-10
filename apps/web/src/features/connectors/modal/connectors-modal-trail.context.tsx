'use client';

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

/** A page inside a section, after the section's own crumb ("Connect account"). */
export interface ConnectorsModalCrumb {
  label: string;
}

interface ConnectorsModalTrailValue {
  trail: ConnectorsModalCrumb[];
  /** Back to the section's own list, from the section crumb. */
  onBack: (() => void) | null;
  setTrail: (
    trail: ConnectorsModalCrumb[],
    onBack: (() => void) | null,
  ) => void;
}

const ConnectorsModalTrailContext =
  createContext<ConnectorsModalTrailValue | null>(null);

/**
 * The crumbs after "Connectors > Section" in the modal header. A section that
 * opens a page of its own inside the modal (Connect account, an account's
 * settings, a webhook endpoint) names it here, so the person always sees
 * where they are and the section crumb takes them back. A page replaces the
 * section's list: never a dialog over the modal.
 */
export function ConnectorsModalTrailProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [state, setState] = useState<{
    trail: ConnectorsModalCrumb[];
    onBack: (() => void) | null;
  }>({ onBack: null, trail: [] });

  // Stable, so a section's effect publishes once per page, not per render.
  const setTrail = useCallback(
    (trail: ConnectorsModalCrumb[], onBack: (() => void) | null) =>
      setState({ onBack, trail }),
    [],
  );
  const value = useMemo<ConnectorsModalTrailValue>(
    () => ({ onBack: state.onBack, setTrail, trail: state.trail }),
    [setTrail, state],
  );

  return (
    <ConnectorsModalTrailContext.Provider value={value}>
      {children}
    </ConnectorsModalTrailContext.Provider>
  );
}

export function useConnectorsModalTrailValue(): ConnectorsModalTrailValue | null {
  return useContext(ConnectorsModalTrailContext);
}

/**
 * Names the page a section shows inside the modal. Pass an empty trail for the
 * section's own list. Outside the modal it does nothing.
 */
export function useConnectorsModalTrail(
  trail: ConnectorsModalCrumb[],
  onBack: () => void,
): void {
  const context = useContext(ConnectorsModalTrailContext);
  const setTrail = context?.setTrail;
  const key = trail.map((crumb) => crumb.label).join('\u0000');
  // The latest callback, read when the crumb is clicked: a new function on
  // every render must not republish the trail.
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  // use-effect-audit: ignore publishes the open page to the modal header
  useEffect(() => {
    if (!setTrail) {
      return;
    }
    setTrail(
      key ? key.split('\u0000').map((label) => ({ label })) : [],
      key ? () => onBackRef.current() : null,
    );
    return () => setTrail([], null);
  }, [key, setTrail]);
}
