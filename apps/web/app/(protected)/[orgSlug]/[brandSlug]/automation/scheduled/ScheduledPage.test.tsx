import '@testing-library/jest-dom/vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduledItem } from '@/features/automation/props/scheduled.props';
import ScheduledPage from './ScheduledPage';

const mocks = vi.hoisted(() => ({
  conversations: [] as Array<{ id: string; label: string }>,
  error: null as Error | null,
  isLoading: false,
  items: [] as ScheduledItem[],
  onRunNow: vi.fn(),
  openConfirm: vi.fn(),
  onToggle: vi.fn(),
  params: new Map<string, string>(),
  push: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
}));

vi.mock('./use-scheduled-items', () => ({
  useScheduledItems: () => ({
    conversations: mocks.conversations,
    error: mocks.error,
    isLoading: mocks.isLoading,
    items: mocks.items,
    onRunNow: mocks.onRunNow,
    onToggle: mocks.onToggle,
    refresh: mocks.refresh,
  }),
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm: mocks.openConfirm }) }),
);

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    getCreditsEstimate: async () => ({
      availableCredits: 40,
      hasInsufficientCredits: false,
      totalCredits: 12,
    }),
  }),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-one',
    isReady: true,
    organizationId: 'org-one',
  }),
}));

vi.mock('@/components/content/admin-filters/useAdminSearchParam', () => ({
  useAdminSearchParam: () => ({ search: '', setSearch: vi.fn() }),
}));

vi.mock(
  '@/features/workflows/components/schedule/WorkflowScheduleDialog',
  () => ({
    WorkflowScheduleDialog: ({ workflowId }: { workflowId: string }) => (
      <div role="dialog">Schedule dialog for {workflowId}</div>
    ),
  }),
);

vi.mock('@/features/automation/components/ScheduledConversationDialog', () => ({
  ScheduledConversationDialog: ({
    conversation,
  }: {
    conversation?: { label: string };
  }) => (
    <div role="dialog">
      {conversation ? `Edit conversation ${conversation.label}` : null}
    </div>
  ),
}));

vi.mock('@ui/layout/subbar-controls/SubbarControls', () => ({
  default: ({ primaryAction }: { primaryAction?: ReactNode }) => (
    <div>{primaryAction}</div>
  ),
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'brand-one', orgSlug: 'org-one' }),
  usePathname: () => '/org-one/brand-one/automation/runs',
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => ({
    get: (key: string) => mocks.params.get(key) ?? null,
    toString: () => new URLSearchParams([...mocks.params]).toString(),
  }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    label,
    leading,
    refresh,
    right,
  }: {
    children?: ReactNode;
    label?: string;
    leading?: ReactNode;
    refresh?: ReactNode;
    right?: ReactNode;
  }) => (
    <main>
      <h1>{label}</h1>
      {leading}
      {refresh}
      {right}
      {children}
    </main>
  ),
}));

vi.mock('@ui/content/search-field/SearchField', () => ({
  default: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock('@ui/navigation/filter-menu/FilterMenu', () => ({
  default: ({
    facets,
    onClear,
  }: {
    facets: Array<{
      key: string;
      onChange: (values: string[]) => void;
      options: Array<{ label: string; value: string }>;
    }>;
    onClear: () => void;
  }) => (
    <div>
      {facets.map((facet) =>
        facet.options.map((option) => (
          <button
            key={`${facet.key}-${option.value}`}
            onClick={() => facet.onChange([option.value])}
            type="button"
          >
            {`${facet.key}: ${option.label}`}
          </button>
        )),
      )}
      <button onClick={onClear} type="button">
        Clear filters
      </button>
    </div>
  ),
}));

vi.mock('@ui/navigation/pagination/auto-pagination/AutoPagination', () => ({
  default: ({
    totals,
  }: {
    totals?: { totalDocs?: number; totalPages?: number };
  }) => (
    <nav aria-label="pagination">
      {totals?.totalDocs} schedules / {totals?.totalPages} pages
    </nav>
  ),
}));

const HOUR_MS = 3_600_000;

function item(overrides: Partial<ScheduledItem>): ScheduledItem {
  return {
    cadence: { cron: '0 12 * * *', kind: 'cron' },
    id: 'wf-1',
    kind: 'workflow',
    lastRunAt: new Date(Date.now() - HOUR_MS).toISOString(),
    name: 'Clip to Reel',
    nextRunAt: '2026-12-07T12:00:00.000Z',
    status: 'active',
    timezone: 'UTC',
    ...overrides,
  };
}

const WORKFLOW = item({});
const AGENT = item({
  cadence: { frequency: 'twice_daily', kind: 'frequency' },
  id: 'agent-1',
  kind: 'agent',
  name: 'Trend scanner',
  status: 'failed',
});
const PAUSED = item({
  id: 'wf-2',
  name: 'Newsletter draft',
  nextRunAt: null,
  status: 'paused',
});

function rowOf(name: string): HTMLElement {
  const row = screen.getByText(name).closest('tr');
  if (!row) throw new Error(`No row for ${name}`);
  return row;
}

/** The Runs page around it owns the header controls and the create dialog. */
function Host() {
  const [isCreating, setIsCreating] = useState(false);
  return (
    <>
      <ScheduledPage
        controls={<div>Page controls</div>}
        onNewConversation={() => setIsCreating(true)}
      />
      {isCreating ? <div role="status">Creating</div> : null}
    </>
  );
}

const renderPage = () => render(<Host />);

describe('ScheduledPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.conversations = [];
    mocks.error = null;
    mocks.isLoading = false;
    mocks.items = [WORKFLOW, AGENT, PAUSED];
    mocks.params = new Map();
  });

  it('lists workflows and agents with cadence, status and next run in one table', () => {
    renderPage();

    expect(screen.getByRole('heading', { name: 'Runs' })).toBeInTheDocument();
    expect(
      within(rowOf('Clip to Reel')).getByText('Every day at noon'),
    ).toBeInTheDocument();
    expect(
      within(rowOf('Clip to Reel')).getByText('Mon, Dec 7, 12:00 PM UTC'),
    ).toBeInTheDocument();
    expect(
      within(rowOf('Trend scanner')).getByText('Twice a day'),
    ).toBeInTheDocument();
    expect(
      within(rowOf('Trend scanner')).getByText('Last run failed'),
    ).toBeInTheDocument();
    expect(
      within(rowOf('Newsletter draft')).getByText('Paused'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveTextContent('3 schedules / 1 pages');
  });

  it('runs a schedule now from its row once the spend is confirmed', async () => {
    renderPage();

    fireEvent.click(
      within(rowOf('Trend scanner')).getByRole('button', { name: 'Run now' }),
    );

    await waitFor(() => expect(mocks.openConfirm).toHaveBeenCalled());
    const question = mocks.openConfirm.mock.calls[0]?.[0];
    expect(question.message).toContain('Trend scanner');
    expect(mocks.onRunNow).not.toHaveBeenCalled();
    await question.onConfirm();
    expect(mocks.onRunNow).toHaveBeenCalledWith(AGENT);
  });

  it('says what share of the usage left it takes before a scheduled workflow runs', async () => {
    renderPage();

    fireEvent.click(
      within(rowOf('Clip to Reel')).getByRole('button', { name: 'Run now' }),
    );

    await waitFor(() => expect(mocks.openConfirm).toHaveBeenCalled());
    expect(mocks.openConfirm.mock.calls[0]?.[0].message).toBe(
      'Running Clip to Reel uses about 30% of your remaining usage. Estimated 12 credits. Price checked again at launch.',
    );
  });

  it('shows only the schedules matching the status filter in the URL', () => {
    mocks.params = new Map([['status', 'paused']]);
    renderPage();

    expect(screen.getByText('Newsletter draft')).toBeInTheDocument();
    expect(screen.queryByText('Clip to Reel')).not.toBeInTheDocument();
    expect(screen.queryByText('Trend scanner')).not.toBeInTheDocument();
  });

  it('writes a chosen filter to the URL and restarts from the first page', () => {
    mocks.params = new Map([
      ['view', 'schedules'],
      ['page', '3'],
    ]);
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'type: Workflow' }));

    expect(mocks.replace).toHaveBeenCalledWith(
      '/org-one/brand-one/automation/runs?view=schedules&type=workflow',
      { scroll: false },
    );
  });

  it('tells the viewer when nothing matches the filters', () => {
    mocks.params = new Map([
      ['type', 'agent'],
      ['status', 'paused'],
    ]);
    renderPage();

    expect(
      screen.getByText('No schedules match these filters'),
    ).toBeInTheDocument();
  });

  it('offers to schedule a conversation on an empty page', () => {
    mocks.items = [];
    renderPage();

    expect(screen.getByText('Nothing is scheduled')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Schedule a conversation' }),
    );

    expect(screen.getByRole('status')).toHaveTextContent('Creating');
  });

  it('lists a scheduled conversation among the other schedules', () => {
    mocks.items = [
      item({
        id: 'conv-1',
        kind: 'conversation',
        name: 'Weekly content plan',
        threadId: 'thread-1',
      }),
    ];
    renderPage();

    expect(
      within(rowOf('Weekly content plan')).getByText('Conversation'),
    ).toBeInTheDocument();
  });

  it('reloads the schedules from the header Refresh button', async () => {
    renderPage();
    mocks.refresh.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
  });

  it('shows a retry when the list fails to load and nothing is on screen', () => {
    mocks.items = [];
    mocks.error = new Error('boom');
    renderPage();

    expect(screen.getByText("Schedules couldn't load.")).toBeInTheDocument();
  });
});
