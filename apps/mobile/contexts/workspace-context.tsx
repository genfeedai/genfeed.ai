import type { OrganizationOption } from '@genfeedai/contracts/interfaces';
import {
  createContext,
  Fragment,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import { useMobileAuth } from '@/contexts/auth-context';
import { fetchUpcoming } from '@/hooks/use-schedule';
import type { RequestScope } from '@/services/api/request-scope';
import {
  activateOrganization,
  fetchWorkspaces,
  selectBrand,
  type Workspaces,
} from '@/services/api/workspaces';

interface WorkspaceContextValue {
  brandLabel: string | null;
  current: RequestScope | null;
  error: Error | null;
  organizationLabel: string | null;
  organizations: OrganizationOption[];
  refresh: () => Promise<void>;
  switchTo: (next: RequestScope) => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue>({
  brandLabel: null,
  current: null,
  error: null,
  organizationLabel: null,
  organizations: [],
  refresh: async () => undefined,
  switchTo: async () => undefined,
});

/**
 * The organization and brand the app works in. The account has one, shared by
 * every device, so opening another on the computer moves the phone too.
 */
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { getToken } = useMobileAuth();
  const [workspaces, setWorkspaces] = useState<Workspaces | null>(null);
  const [error, setError] = useState<Error | null>(null);
  // A new value starts every screen again, so none keeps the old brand's data.
  const [visit, setVisit] = useState(0);
  const shownRef = useRef<RequestScope | null>(null);
  const latestLoadRef = useRef(0);

  const load = useCallback(async () => {
    const id = ++latestLoadRef.current;
    const token = await getToken();
    if (!token) return;
    const next = await fetchWorkspaces(token);
    if (latestLoadRef.current !== id) return;

    const shown = shownRef.current;
    shownRef.current = next.current;
    setWorkspaces(next);
    setError(null);
    if (
      shown &&
      (shown.brandId !== next.current.brandId ||
        shown.organizationId !== next.current.organizationId)
    ) {
      setVisit((count) => count + 1);
      // The home screen widget shows this brand's posts.
      void fetchUpcoming(token).catch(() => undefined);
    }
  }, [getToken]);

  const refresh = useCallback(async () => {
    try {
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause
          : new Error('Your workspaces could not be loaded.'),
      );
    }
  }, [load]);

  const switchTo = useCallback(
    async (next: RequestScope) => {
      try {
        const token = await getToken();
        if (!token) throw new Error('Sign in again to continue.');
        if (shownRef.current?.organizationId !== next.organizationId) {
          await activateOrganization(token, next.organizationId);
        }
        await selectBrand(token, next.brandId);
      } finally {
        // Also after a failure: the organization may already have changed.
        await refresh();
      }
    },
    [getToken, refresh],
  );

  // use-effect-audit: ignore loads on mount and each time the app is reopened
  useEffect(() => {
    void refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  const value = useMemo<WorkspaceContextValue>(() => {
    const current = workspaces?.current ?? null;
    const organizations = workspaces?.organizations ?? [];
    const organization = organizations.find(
      ({ id }) => id === current?.organizationId,
    );
    return {
      brandLabel:
        organization?.brands.find(({ id }) => id === current?.brandId)?.label ??
        null,
      current,
      error,
      organizationLabel: organization?.label ?? null,
      organizations,
      refresh,
      switchTo,
    };
  }, [error, refresh, switchTo, workspaces]);

  return (
    <WorkspaceContext.Provider value={value}>
      <Fragment key={visit}>{children}</Fragment>
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  return useContext(WorkspaceContext);
}
