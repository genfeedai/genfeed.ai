import { ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MissionControl from './mission-control';

const state = vi.hoisted(() => ({
  executions: [] as unknown[],
  isError: false,
  params: [] as unknown[],
  refresh: vi.fn(),
  searchParams: new URLSearchParams(),
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/brand/automation/runs',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => state.searchParams,
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/brand${path}` }),
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  isCollectionFetchReady: () => true,
  toBrandListParams: () => ({ brandId: 'brand-1' }),
  useCollectionScope: () => ({
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
    pageScope: 'brand',
  }),
}));

vi.mock('@/hooks/data/workflow-executions/use-workflow-executions', () => ({
  useWorkflowExecutions: (params: unknown) => {
    state.params.push(params);
    return {
      executions: state.executions,
      pageTotals: { totalDocs: 61, totalPages: 5 },
      isLoading: false,
      isError: state.isError,
      refresh: state.refresh,
      stats: { total: 0 },
    };
  },
}));
vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    label,
    leading,
    right,
    children,
  }: {
    label: string;
    leading?: ReactNode;
    right: ReactNode;
    children: ReactNode;
  }) => (
    <main>
      <h1>{label}</h1>
      <header>
        {leading}
        {right}
      </header>
      {children}
    </main>
  ),
}));
vi.mock('./PlannedRuns', () => ({
  default: () => <div>Planned runs</div>,
}));

vi.mock('@/hooks/media/use-ingredients-by-id', () => ({
  useIngredientsById: () => new Map(),
}));

describe('MissionControl', () => {
  beforeEach(() => {
    state.executions = [];
    state.isError = false;
    state.params = [];
    state.searchParams = new URLSearchParams();
    state.refresh.mockReset();
  });
  it('requests the server page named in the URL instead of a fixed cap', () => {
    state.searchParams = new URLSearchParams('page=4');
    render(<MissionControl controls={<div>Page controls</div>} />);
    expect(state.params[0]).toMatchObject({
      brandId: 'brand-1',
      limit: ITEMS_PER_PAGE,
      page: 4,
      sort: 'createdAt: -1',
    });
  });
  it.each([
    ['status', 'status: 1'],
    ['-durationMs', 'durationMs: -1'],
    ['createdAt', 'createdAt: 1'],
  ])('sorts the run history by ?sort=%s', (urlSort, apiSort) => {
    state.searchParams = new URLSearchParams(`sort=${urlSort}`);
    render(<MissionControl controls={<div>Page controls</div>} />);
    expect(state.params[0]).toMatchObject({ sort: apiSort });
  });
  it('ignores a sort on a column the API cannot order by', () => {
    state.searchParams = new URLSearchParams('sort=-credits');
    render(<MissionControl controls={<div>Page controls</div>} />);
    expect(state.params[0]).toMatchObject({ sort: 'createdAt: -1' });
  });
  it('keeps header tools available and offers retry without an empty-list message on failure', async () => {
    state.isError = true;
    render(<MissionControl controls={<div>Page controls</div>} />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Runs' }),
    ).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText('Search runs').closest('header'),
    ).not.toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Runs could not be loaded.',
    );
    expect(screen.queryByText('No runs yet.')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(state.refresh).toHaveBeenCalledOnce();
  });
  it('puts what runs now above what has finished, in one table', () => {
    state.executions = [
      { id: 'run-2', label: 'Weekly recap', status: 'COMPLETED' },
      { id: 'run-1', label: 'Live render', status: 'RUNNING' },
    ].map(({ id, label, status }) => ({
      createdAt: '2026-10-01T10:00:00.000Z',
      id,
      status,
      workflow: { id: 'wf-1', label },
      workflowId: 'wf-1',
    }));
    render(<MissionControl controls={<div>Page controls</div>} />);
    expect(screen.getAllByRole('table')).toHaveLength(1);
    const rows = within(screen.getByRole('table'))
      .getAllByRole('row')
      .map((row) => row.textContent);
    expect(rows.slice(1)).toEqual([
      'Running now',
      expect.stringContaining('Live render'),
      'Finished',
      expect.stringContaining('Weekly recap'),
    ]);
  });
  it('names the runs and says what one is', () => {
    render(<MissionControl controls={<div>Page controls</div>} />);
    expect(
      screen.getByRole('heading', { level: 2, name: 'Runs' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Each run is one time a workflow did its work.'),
    ).toBeInTheDocument();
  });
  it('distinguishes a filtered empty result and lets the user clear it', () => {
    render(<MissionControl controls={<div>Page controls</div>} />);
    fireEvent.change(screen.getByPlaceholderText('Search runs'), {
      target: { value: 'missing' },
    });
    expect(screen.getByText('No runs match your search.')).toBeInTheDocument();
    const clearButtons = screen.getAllByRole('button', {
      name: 'Clear search',
    });
    fireEvent.click(clearButtons[clearButtons.length - 1]);
    expect(screen.getByPlaceholderText('Search runs')).toHaveValue('');
    expect(screen.getByText('No runs yet.')).toBeInTheDocument();
  });
});
