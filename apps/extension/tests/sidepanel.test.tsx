import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const testDir = path.dirname(fileURLToPath(import.meta.url));

vi.mock('@genfeedai/auth-client/react', () => ({
  useAuth: () => ({
    getToken: vi.fn(),
    isLoaded: true,
    isSignedIn: false,
  }),
}));

const auth = vi.hoisted(() => ({ getToken: vi.fn(), getAuthContext: vi.fn() }));
vi.mock('~services/auth.service', () => ({
  authService: auth,
  getJWTToken: vi.fn(),
}));

vi.mock('~components/chat/ChatContainer', () => ({
  ChatContainer: (props: {
    initialAuthor?: string;
    initialContent?: string;
    initialPlatform?: string;
    initialUrl?: string;
    mode?: string;
  }) => (
    <div
      data-author={props.initialAuthor ?? ''}
      data-content={props.initialContent ?? ''}
      data-mode={props.mode ?? 'chat'}
      data-platform={props.initialPlatform ?? ''}
      data-url={props.initialUrl ?? ''}
    >
      Composer ready
    </div>
  ),
}));
vi.mock('~components/create/CreatePanel', () => ({
  CreatePanel: () => null,
}));
vi.mock('~components/history/ThreadList', () => ({
  ThreadList: () => null,
}));
vi.mock('~components/navigation/SidebarNav', () => ({
  SidebarNav: () => null,
}));
vi.mock('~components/settings/SettingsPanel', () => ({
  SettingsPanel: () => <div>Settings panel</div>,
}));
vi.mock('~store/use-settings-store', () => ({
  useSettingsStore: () => ({}),
}));
vi.mock('~utils/logger.util', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));

vi.mock('~hooks/use-extension-theme', () => ({
  useExtensionTheme: () => true,
}));
vi.mock('~hooks/use-account-theme-sync', () => ({
  useAccountThemeSync: vi.fn(),
}));
vi.mock('~components/settings/BrandSelector', () => ({
  BrandSelector: () => null,
}));
vi.mock('~components/pages/LoginPage', () => ({
  default: () => <div>Login Page</div>,
}));
vi.mock('~components/pages/ImportedSourcesPage', () => ({
  ImportedSourcesPage: () => null,
}));
vi.mock('~components/pages/KnowledgeCapturePage', () => ({
  KnowledgeCapturePage: () => null,
}));
vi.mock('~services/error-tracking.service', () => ({
  initializeErrorTracking: vi.fn(),
}));
vi.mock('~store/use-chat-store', () => ({ useChatStore: () => false }));
vi.mock('~style.css', () => ({}));

import { usePanelNavigationStore } from '~store/use-panel-navigation-store';
import SidePanel from '../src/sidepanel';

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(chrome, {
    windows: {
      getCurrent: (
        _options: unknown,
        callback: (current: { id: number }) => void,
      ) => callback({ id: 3 }),
    },
  });
  auth.getToken.mockResolvedValue('existing-token');
  auth.getAuthContext.mockReset();
});

describe('SidePanel', () => {
  it('keeps the first remix during workspace startup and ignores other windows', async () => {
    const pending = Promise.withResolvers<unknown>();
    auth.getAuthContext.mockReturnValue(pending.promise);
    render(<SidePanel />);
    const respond = vi.fn();
    const open = (windowId: number, content: string) => {
      for (const [listener] of vi.mocked(chrome.runtime.onMessage.addListener)
        .mock.calls) {
        listener(
          {
            type: 'OPEN_MODE',
            windowId,
            payload: {
              type: 'REMIX',
              content,
              url: 'https://www.threads.com/t/abc',
            },
          },
          {},
          respond,
        );
      }
    };
    act(() => {
      open(3, 'Selected post');
      open(4, 'Other post');
    });
    expect(respond).toHaveBeenCalledExactlyOnceWith({ opened: true });
    await act(async () => pending.resolve({ organization: { id: 'org-1' } }));
    expect((await screen.findByText('Composer ready')).dataset).toMatchObject({
      mode: 'remix',
      content: 'Selected post',
    });
  });

  it('replaces a crashed side panel with a readable message', () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    Object.assign(chrome.windows, {
      getCurrent: () => {
        throw new Error('Could not resolve bundle');
      },
    });
    render(<SidePanel />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Genfeed ran into a problem',
    );
    consoleError.mockRestore();
  });

  it('opens on Reply, not on the agent', async () => {
    auth.getAuthContext.mockResolvedValue({ organization: { id: 'org-1' } });
    render(<SidePanel />);

    expect((await screen.findByText('Composer ready')).dataset.mode).toBe(
      'reply',
    );
  });

  it('validates the stored credential against the API even if the React session is unavailable', async () => {
    auth.getAuthContext.mockResolvedValue({ organization: { id: 'org-1' } });
    render(<SidePanel />);
    expect(await screen.findByText('Composer ready')).toBeInTheDocument();
    expect(auth.getAuthContext).toHaveBeenCalledWith(true);
  });

  it('shows the actual API failure and retries without reopening or clearing the credential', async () => {
    auth.getAuthContext
      .mockRejectedValueOnce(
        new Error(
          'Could not load your Genfeed workspace (HTTP 503). Retry in a moment.',
        ),
      )
      .mockResolvedValueOnce({ organization: { id: 'org-1' } });
    render(<SidePanel />);
    expect(await screen.findByText(/HTTP 503/)).toBeInTheDocument();
    expect(
      screen.queryByText(/Complete account setup/),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Composer ready')).toBeInTheDocument();
    expect(auth.getAuthContext).toHaveBeenCalledTimes(2);
  });

  it('shows the sign-in screen instead of an error when signed out', async () => {
    auth.getAuthContext.mockRejectedValue(
      new Error(
        'Your Genfeed session expired. Sign in in the web app, then retry.',
      ),
    );
    render(<SidePanel />);
    expect(await screen.findByText('Login Page')).toBeInTheDocument();
    expect(screen.queryByText(/session expired/)).not.toBeInTheDocument();
  });

  it('opens the configured web app from the blocked panel', async () => {
    auth.getAuthContext.mockRejectedValue(
      new Error(
        'Your session is valid, but Genfeed did not return an active workspace.',
      ),
    );
    vi.mocked(chrome.tabs.create).mockResolvedValue({} as never);
    render(<SidePanel />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Open Genfeed' }),
    );
    await waitFor(() =>
      expect(chrome.tabs.create).toHaveBeenCalledWith({
        url: expect.stringMatching(/^https:\/\/app\.genfeed\.(ai|localhost)/),
      }),
    );
  });

  it('handles a network failure without an unhandled rejection or a false onboarding claim', async () => {
    auth.getAuthContext.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<SidePanel />);
    expect(await screen.findByText(/Could not connect/)).toBeInTheDocument();
    expect(
      screen.queryByText(/Complete account setup/),
    ).not.toBeInTheDocument();
  });

  it.each(['REPLY', 'REMIX'])(
    'opens %s with the source post, its author and its platform',
    async (type) => {
      auth.getAuthContext.mockResolvedValue({ organization: { id: 'org-1' } });
      render(<SidePanel />);
      expect(await screen.findByText('Composer ready')).toBeInTheDocument();
      const message = {
        payload: {
          author: '@ada',
          content: 'We just launched.',
          platform: 'reddit',
          type,
          url: 'https://www.reddit.com/r/a/comments/abc/title/',
        },
        type: 'OPEN_MODE',
      };

      act(() => {
        for (const [listener] of vi.mocked(chrome.runtime.onMessage.addListener)
          .mock.calls) {
          (listener as (message: unknown) => void)(message);
        }
      });

      await waitFor(() =>
        expect(screen.getByText('Composer ready').dataset).toMatchObject({
          author: '@ada',
          content: 'We just launched.',
          mode: type.toLowerCase(),
          platform: 'reddit',
          url: 'https://www.reddit.com/r/a/comments/abc/title/',
        }),
      );
    },
  );

  it('opens the settings tab when the page asks for provider settings', async () => {
    auth.getAuthContext.mockResolvedValue({ organization: { id: 'org-1' } });
    render(<SidePanel />);
    expect(await screen.findByText('Composer ready')).toBeInTheDocument();

    act(() => {
      for (const [listener] of vi.mocked(chrome.runtime.onMessage.addListener)
        .mock.calls) {
        (listener as (message: unknown) => void)({
          payload: { content: '', type: 'SETTINGS', url: '' },
          type: 'OPEN_MODE',
        });
      }
    });

    expect(await screen.findByText('Settings panel')).toBeInTheDocument();
  });

  it('opens the settings tab when a component in the panel asks for it', async () => {
    auth.getAuthContext.mockResolvedValue({ organization: { id: 'org-1' } });
    render(<SidePanel />);
    expect(await screen.findByText('Composer ready')).toBeInTheDocument();

    act(() => usePanelNavigationStore.getState().requestTab('settings'));

    expect(await screen.findByText('Settings panel')).toBeInTheDocument();
    expect(usePanelNavigationStore.getState().requestedTab).toBeNull();
  });

  it('uses ThreadList for the history tab', () => {
    const sidepanelPath = path.resolve(testDir, '../src/sidepanel.tsx');
    const source = readFileSync(sidepanelPath, 'utf8');

    expect(source).toContain(
      "import { ThreadList } from '~components/history/ThreadList';",
    );
    expect(source).toContain(
      "return <ThreadList onOpenThread={() => onActiveTabChange('chat')} />;",
    );
  });

  it('uses the shared extension theme adapter instead of forcing dark mode', () => {
    const sidepanelPath = path.resolve(testDir, '../src/sidepanel.tsx');
    const source = readFileSync(sidepanelPath, 'utf8');

    expect(source).toContain(
      "import { useExtensionTheme } from '~hooks/use-extension-theme';",
    );
    expect(source).toContain('useExtensionTheme();');
    expect(source).not.toContain("setAttribute('data-theme', 'dark')");
  });

  it('keeps Add to Knowledge off the import route', () => {
    const sidepanelPath = path.resolve(testDir, '../src/sidepanel.tsx');
    const source = readFileSync(sidepanelPath, 'utf8');

    expect(source).toContain('KnowledgeCapturePage');
    expect(source).toContain("type: 'addToKnowledge'");
    expect(source).not.toContain('captureSave');
    expect(source).not.toContain("event: 'importedSourceSave'");
  });
});

vi.mock('~hooks/use-workspace', async () => {
  const React = await import('react');
  const { loadWorkspace, subscribeWorkspace, getWorkspaceState } = await import(
    '~services/workspace.service'
  );
  return {
    useWorkspace: () => {
      const state = React.useSyncExternalStore(
        subscribeWorkspace,
        getWorkspaceState,
      );
      React.useEffect(() => {
        void loadWorkspace({ forceRefresh: true }).catch(() => undefined);
      }, []);
      return state;
    },
  };
});
vi.mock('~services/workspace.service', () => {
  let state: unknown = { status: 'loading' };
  const listeners = new Set<() => void>();
  return {
    getWorkspaceState: () => state,
    subscribeWorkspace: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    loadWorkspace: async () => {
      try {
        await auth.getAuthContext(true);
        state = {
          status: 'ready',
          snapshot: {
            organizationId: 'org-1',
            organizationLabel: 'Demo',
            organizations: [],
            brands: [],
            revision: 1,
          },
        };
      } catch (error) {
        state = {
          status: 'blocked',
          error:
            error instanceof TypeError
              ? 'Could not connect to Genfeed. Retry.'
              : (error as Error).message,
          isSignedOut: /Genfeed session expired/.test((error as Error).message),
        };
      }
      for (const listener of listeners) listener();
    },
  };
});
vi.mock('~components/settings/OrganizationSelector', () => ({
  OrganizationSelector: () => <div>Workspace selector</div>,
}));
