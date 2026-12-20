import { selectFilterOption } from '@app-tests/filter-menu.helpers';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import {
  ContextSidebarOutlet,
  ContextSidebarProvider,
} from '@contexts/ui/context-sidebar-context';
import { AgentFailureReason } from '@genfeedai/contracts';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PropsWithChildren, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import pages from '../../../../../messages/en/pages';
import AgentFailuresPage from './content';
import '@testing-library/jest-dom/vitest';

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  searchParams: new URLSearchParams(),
  getService: vi.fn(),
  list: vi.fn(),
  notifyError: vi.fn(),
  setResolved: vi.fn(),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/automation/agent-failures',
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => mocks.searchParams,
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getService,
}));
vi.mock('@/components/content/admin-filters/useAdminSearchParam', async () => {
  const { useState } = await import('react');
  return {
    // The real hook keeps the term in the URL; state is enough for the page.
    useAdminSearchParam: () => {
      const [search, setSearch] = useState(mocks.searchParams.get('q') ?? '');
      return { search, setSearch };
    },
  };
});
vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    leading,
    right,
  }: PropsWithChildren<{ leading?: ReactNode; right?: ReactNode }>) => (
    <>
      {leading}
      {right}
      {children}
    </>
  ),
}));
vi.mock('@/components/overview/WorkspaceSurface', () => ({
  WorkspaceSurface: ({ children }: PropsWithChildren) => children,
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.notifyError }),
  },
}));
vi.mock('@ui/loading/fallback/LazyLoadingFallback', () => ({
  default: () => 'Loading failures',
}));

function PageWithSidebar() {
  return (
    <ContextSidebarProvider>
      <ContextSidebarOutlet testId="rail" />
      <AgentFailuresPage />
    </ContextSidebarProvider>
  );
}

describe('AgentFailuresPage', () => {
  it('provides an English label for every failure reason', () => {
    expect(Object.keys(pages.agentFailures.reasons).toSorted()).toEqual(
      Object.values(AgentFailureReason).toSorted(),
    );
    for (const label of Object.values(pages.agentFailures.reasons)) {
      expect(label.trim().length).toBeGreaterThan(0);
    }
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.searchParams = new URLSearchParams();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
    mocks.getService.mockResolvedValue({
      listAdminFailures: mocks.list,
      setAdminFailureResolved: mocks.setResolved,
    });
    mocks.list.mockResolvedValue([]);
  });

  it('renders an empty feed', async () => {
    render(<AgentFailuresPage />, { wrapper: queryClientWrapper() });
    expect(
      await screen.findByText('No agent failures found'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Previous' })).toBeNull();
    expect(mocks.list).toHaveBeenCalledWith(
      undefined,
      0,
      expect.any(AbortSignal),
      'open',
      '',
    );
  });

  it('aborts a request still in flight on unmount', async () => {
    mocks.list.mockReturnValueOnce(new Promise(() => {}));
    const { unmount } = render(<AgentFailuresPage />, {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() => expect(mocks.list).toHaveBeenCalledOnce());
    const signal = mocks.list.mock.calls[0][2];

    unmount();

    await waitFor(() => expect(signal.aborted).toBe(true));
  });

  it('sends the searched text to the server and explains an empty result', async () => {
    mocks.searchParams = new URLSearchParams('q=timeout');
    render(<AgentFailuresPage />, { wrapper: queryClientWrapper() });

    expect(
      await screen.findByText('No agent failures match your search'),
    ).toBeInTheDocument();
    expect(mocks.list).toHaveBeenCalledWith(
      undefined,
      0,
      expect.any(AbortSignal),
      'open',
      'timeout',
    );
    expect(
      screen.getByRole('textbox', {
        name: 'Search failures, workflows, organizations or run ID',
      }),
    ).toHaveValue('timeout');
  });

  it('supports retry after a failed request', async () => {
    mocks.list.mockRejectedValueOnce(new Error('offline'));
    render(<AgentFailuresPage />, { wrapper: queryClientWrapper() });
    expect(
      await screen.findByText('Agent failures could not be loaded.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(
      await screen.findByText('No agent failures found'),
    ).toBeInTheDocument();
  });

  it('shows failure recovery and paginates across organizations', async () => {
    mocks.list.mockResolvedValueOnce(
      Array.from({ length: 20 }, (_, index) => ({
        id: `run-${index}`,
        organizationId: `org-${index}`,
        workflowId: 'workflow-1',
        createdAt: '2026-09-01T12:00:00Z',
        failureReason: 'TIMEOUT',
        error: 'Provider request abc timed out after 60 seconds.',
        failure: {
          summary: 'The provider timed out.',
          recovery: 'Retry the run.',
        },
      })),
    );
    render(<AgentFailuresPage />, { wrapper: queryClientWrapper() });
    expect(await screen.findByText('org-19')).toBeInTheDocument();
    expect(
      screen.getAllByText('Provider request abc timed out after 60 seconds.'),
    ).toHaveLength(20);
    expect(screen.queryByText('Retry the run.')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() =>
      expect(mocks.list).toHaveBeenLastCalledWith(
        undefined,
        20,
        expect.any(AbortSignal),
        'open',
        '',
      ),
    );
    expect(
      await screen.findByText('No agent failures found'),
    ).toBeInTheDocument();
  });
  it('resets pagination when filtering by reason', async () => {
    mocks.list.mockResolvedValueOnce(
      Array.from({ length: 20 }, (_, index) => ({
        id: `run-${index}`,
        organizationId: 'org-1',
        workflowId: 'workflow-1',
        createdAt: '2026-09-01T12:00:00Z',
      })),
    );
    const user = userEvent.setup();
    render(<AgentFailuresPage />, { wrapper: queryClientWrapper() });
    await screen.findAllByText('org-1');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('No agent failures found');
    await selectFilterOption(user, 'Failure reason', 'Timeout');
    await waitFor(() =>
      expect(mocks.list).toHaveBeenLastCalledWith(
        'TIMEOUT',
        0,
        expect.any(AbortSignal),
        'open',
        '',
      ),
    );
  });

  it('searches failures from the first page', async () => {
    mocks.list.mockResolvedValueOnce(
      Array.from({ length: 20 }, (_, index) => ({
        id: `run-${index}`,
        organizationId: 'org-1',
        workflowId: 'workflow-1',
        createdAt: '2026-09-01T12:00:00Z',
      })),
    );
    const user = userEvent.setup();
    render(<AgentFailuresPage />, { wrapper: queryClientWrapper() });
    await screen.findAllByText('org-1');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('No agent failures found');

    await user.type(
      screen.getByRole('textbox', {
        name: 'Search failures, workflows, organizations or run ID',
      }),
      'timed out{Enter}',
    );

    await waitFor(() =>
      expect(mocks.list).toHaveBeenLastCalledWith(
        undefined,
        0,
        expect.any(AbortSignal),
        'open',
        'timed out',
      ),
    );
  });

  it('shows the organization as a tile with its name, never its id', async () => {
    mocks.list.mockResolvedValueOnce([
      {
        id: 'run-1',
        organization: { id: 'org-1', label: 'Acme Studio' },
        organizationId: 'org-1',
        workflowId: 'workflow-1',
        createdAt: '2026-09-01T12:00:00Z',
        error: 'Nodes failed: prepare-turn: request.threadId is required',
      },
    ]);
    render(<AgentFailuresPage />, { wrapper: queryClientWrapper() });

    expect(await screen.findByText('Acme Studio')).toBeInTheDocument();
    expect(screen.getByText('AS')).toBeInTheDocument();
    expect(screen.queryByText('org-1')).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Open organization Acme Studio' }),
    ).toHaveAttribute('href', '/admin/customers/organizations/org-1');
    expect(
      screen.getByText('request.threadId is required'),
    ).toBeInTheDocument();
  });

  it('keeps the run id and the full error in the row sidebar', async () => {
    mocks.list.mockResolvedValueOnce([
      {
        id: 'run-1',
        organization: { id: 'org-1', label: 'Acme Studio' },
        organizationId: 'org-1',
        workflowId: 'workflow-1',
        createdAt: '2026-09-01T12:00:00Z',
        error: 'Nodes failed: prepare-turn: request.threadId is required',
        failure: { recovery: 'Retry the run.' },
      },
    ]);
    const user = userEvent.setup();
    render(<PageWithSidebar />, { wrapper: queryClientWrapper() });
    await screen.findByText('Acme Studio');
    expect(screen.queryByText('run-1')).not.toBeInTheDocument();
    expect(screen.queryByText('Full error')).not.toBeInTheDocument();

    await user.click(screen.getByText('request.threadId is required'));

    const rail = screen.getByTestId('rail');
    expect(rail).toHaveTextContent('run-1');
    expect(rail).toHaveTextContent('Full error');
    expect(rail).toHaveTextContent(
      'Nodes failed: prepare-turn: request.threadId is required',
    );
    expect(rail).toHaveTextContent('Retry the run.');
  });

  it('shows the status column only when the list mixes open and resolved runs', async () => {
    const run = {
      id: 'run-1',
      organizationId: 'org-1',
      workflowId: 'workflow-1',
      createdAt: '2026-09-01T12:00:00Z',
    };
    mocks.list.mockResolvedValue([run]);
    const user = userEvent.setup();
    render(<AgentFailuresPage />, { wrapper: queryClientWrapper() });
    await screen.findByText('org-1');
    expect(
      screen.queryByRole('columnheader', { name: /Status/ }),
    ).not.toBeInTheDocument();

    await selectFilterOption(user, 'Status', 'All statuses');

    expect(
      await screen.findByRole('columnheader', { name: /Status/ }),
    ).toBeInTheDocument();
  });

  it('marks a failure resolved and drops it from the open list', async () => {
    mocks.list.mockResolvedValueOnce([
      {
        id: 'run-1',
        organizationId: 'org-1',
        workflowId: 'workflow-1',
        createdAt: '2026-09-01T12:00:00Z',
      },
    ]);
    mocks.setResolved.mockResolvedValue({
      id: 'run-1',
      failureResolvedAt: '2026-09-02T12:00:00Z',
    });
    const user = userEvent.setup();
    render(<AgentFailuresPage />, { wrapper: queryClientWrapper() });
    await screen.findByText('org-1');
    await user.click(screen.getByRole('button', { name: 'Mark resolved' }));
    await waitFor(() =>
      expect(mocks.setResolved).toHaveBeenCalledWith('run-1', true),
    );
    expect(
      await screen.findByText('No agent failures found'),
    ).toBeInTheDocument();
  });

  it('reports a failed resolve and keeps the row', async () => {
    mocks.list.mockResolvedValueOnce([
      {
        id: 'run-1',
        organizationId: 'org-1',
        workflowId: 'workflow-1',
        createdAt: '2026-09-01T12:00:00Z',
      },
    ]);
    mocks.setResolved.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    render(<AgentFailuresPage />, { wrapper: queryClientWrapper() });
    await screen.findByText('org-1');
    await user.click(screen.getByRole('button', { name: 'Mark resolved' }));
    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        'Could not update this failure.',
      ),
    );
    expect(screen.getByText('org-1')).toBeInTheDocument();
  });

  it('opens a prefilled GitHub issue for a failure', async () => {
    mocks.list.mockResolvedValueOnce([
      {
        id: 'run-1',
        organization: { id: 'org-1', label: 'Acme Studio' },
        organizationId: 'org-1',
        workflowId: 'workflow-1',
        createdAt: '2026-09-01T12:00:00Z',
        error: 'Nodes failed: prepare-turn: request.threadId is required',
      },
    ]);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const user = userEvent.setup();
    render(<AgentFailuresPage />, { wrapper: queryClientWrapper() });
    await screen.findByText('Acme Studio');
    await user.click(
      screen.getByRole('button', { name: 'Create GitHub issue' }),
    );
    const url = new URL(open.mock.calls[0][0] as string);
    expect(url.pathname).toBe('/genfeedai/genfeed.ai/issues/new');
    expect(url.searchParams.get('body')).toContain('Acme Studio');
    expect(open.mock.calls[0][2]).toBe('noopener,noreferrer');
    open.mockRestore();
  });

  it('lists resolved failures when the status filter changes', async () => {
    const user = userEvent.setup();
    render(<AgentFailuresPage />, { wrapper: queryClientWrapper() });
    await screen.findByText('No agent failures found');
    await selectFilterOption(user, 'Status', 'Resolved');
    await waitFor(() =>
      expect(mocks.list).toHaveBeenLastCalledWith(
        undefined,
        0,
        expect.any(AbortSignal),
        'resolved',
        '',
      ),
    );
  });

  it('paints the cached failures on a return visit, with no skeleton', async () => {
    mocks.list.mockResolvedValueOnce([
      {
        id: 'run-cached',
        organizationId: 'org-cached',
        workflowId: 'workflow-1',
        createdAt: '2026-09-01T12:00:00Z',
        failureReason: 'TIMEOUT',
        error: 'Provider request timed out.',
      },
    ]);
    const client = createTestQueryClient();
    const first = render(<AgentFailuresPage />, {
      wrapper: queryClientWrapper(client),
    });
    expect(await screen.findByText('org-cached')).toBeInTheDocument();
    first.unmount();
    mocks.list.mockReturnValueOnce(new Promise(() => {}));

    render(<AgentFailuresPage />, { wrapper: queryClientWrapper(client) });

    expect(screen.getByText('org-cached')).toBeInTheDocument();
    expect(screen.queryByText('Loading failures')).not.toBeInTheDocument();
  });
});
