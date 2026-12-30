import type { OrganizationOption } from '@genfeedai/contracts/interfaces';
import {
  createContext,
  Fragment,
  type ReactNode,
  useContext,
  useMemo,
  useSyncExternalStore,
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
  /** Changes when the app moves to another workspace. */
  visit: number;
}

const WorkspaceContext = createContext<WorkspaceContextValue>({
  brandLabel: null,
  current: null,
  error: null,
  organizationLabel: null,
  organizations: [],
  refresh: async () => undefined,
  switchTo: async () => undefined,
  visit: 0,
});

interface WorkspaceState {
  error: Error | null;
  /** A new value starts every screen again, so none keeps the old brand's data. */
  visit: number;
  workspaces: Workspaces | null;
}

/**
 * The organization and brand the app works in. The account has one, shared by
 * every device, so opening another on the computer moves the phone too.
 */
class WorkspaceStore {
  private latestLoad = 0;
  private readonly listeners = new Set<() => void>();
  private state: WorkspaceState = { error: null, visit: 0, workspaces: null };

  constructor(private readonly getToken: () => Promise<string | null>) {}

  readonly getSnapshot = (): WorkspaceState => this.state;

  /** Reads the workspace now and each time the app is opened again. */
  readonly subscribe = (onChange: () => void): (() => void) => {
    this.listeners.add(onChange);
    void this.refresh();
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void this.refresh();
    });
    return () => {
      this.listeners.delete(onChange);
      appState.remove();
    };
  };

  readonly refresh = async (): Promise<void> => {
    try {
      await this.load();
    } catch (cause) {
      this.set({
        error:
          cause instanceof Error
            ? cause
            : new Error('Your workspaces could not be loaded.'),
      });
    }
  };

  readonly switchTo = async (next: RequestScope): Promise<void> => {
    const token = await this.getToken();
    if (!token) throw new Error('Sign in again to continue.');
    try {
      const shown = this.state.workspaces?.current;
      if (shown?.organizationId !== next.organizationId) {
        await activateOrganization(token, next.organizationId);
      }
      await selectBrand(token, next.brandId);
    } catch (cause) {
      // The organization may already have changed.
      await this.refresh();
      throw cause;
    }
    // Fails when the new workspace cannot be read, so nobody is told it opened.
    await this.load();
  };

  private async load(): Promise<void> {
    const id = ++this.latestLoad;
    const token = await this.getToken();
    if (!token) return;
    const workspaces = await fetchWorkspaces(token);
    if (this.latestLoad !== id) return;

    const shown = this.state.workspaces?.current;
    const hasMoved =
      shown !== undefined &&
      (shown.brandId !== workspaces.current.brandId ||
        shown.organizationId !== workspaces.current.organizationId);
    this.set({
      error: null,
      visit: this.state.visit + (hasMoved ? 1 : 0),
      workspaces,
    });
    // The home screen widget shows this brand's posts.
    if (hasMoved) void fetchUpcoming(token).catch(() => undefined);
  }

  private set(change: Partial<WorkspaceState>): void {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { getToken } = useMobileAuth();
  const store = useMemo(() => new WorkspaceStore(getToken), [getToken]);
  const { error, visit, workspaces } = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
  );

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
      refresh: store.refresh,
      switchTo: store.switchTo,
      visit,
    };
  }, [error, store, visit, workspaces]);

  return (
    <WorkspaceContext.Provider value={value}>
      <Fragment key={visit}>{children}</Fragment>
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceContextValue {
  return useContext(WorkspaceContext);
}
