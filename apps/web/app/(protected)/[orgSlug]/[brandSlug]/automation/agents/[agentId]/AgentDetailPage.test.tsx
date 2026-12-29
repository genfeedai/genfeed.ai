import { paginatedResponse } from '@app-tests/paginated-response';
import { AgentAutonomyMode } from '@genfeedai/contracts';
import { ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import type { AgentStrategy } from '@genfeedai/services/automation/agent-strategies.service';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import AgentDetailPage from './AgentDetailPage';
import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const useQueryMock = vi.fn();
const searchState = vi.hoisted(() => ({ page: null as string | null }));
const listOpportunities = vi.hoisted(() => vi.fn());
const findAllPage = vi.hoisted(() =>
  vi.fn(async (params: Record<string, unknown>) => ({
    items: [{ id: 'sample' }],
    total:
      params.agentStrategyId === 'strategy-1' &&
      params.brandId === 'brand-1' &&
      params.reviewState === 'pending'
        ? 72
        : 0,
  })),
);
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ orgId: 'org-1', userId: 'member' }),
}));

vi.mock('next/dynamic', () => ({
  default: () => () => <div>Agent Run Content Grid</div>,
}));

vi.mock('./AgentWorkflowBindCard', () => ({
  default: () => <div>Workflow bind card</div>,
}));

vi.mock('./AgentStrategyPublishToggles', () => ({
  default: ({ agentId }: { agentId: string }) => (
    <div data-testid="agent-publish-policy">{agentId}</div>
  ),
}));

vi.mock('./AgentDailyVideoBudgetCard', () => ({
  default: () => <div data-testid="agent-daily-video-budget" />,
}));

vi.mock('./AgentActivitySection', () => ({
  default: () => <div data-testid="agent-activity-section" />,
}));

vi.mock('./AgentLatestReport', () => ({
  default: () => <div data-testid="agent-latest-report" />,
}));

const openConversation = vi.hoisted(() => vi.fn());

vi.mock('../content-agent-prompts', () => ({
  buildContentAgentUpdatePrompt: (input: {
    brandId?: string;
    id: string;
    label: string;
  }) =>
    `Update the content agent "${input.label}" (id: ${input.id}). Brand id: ${input.brandId}.`,
}));
vi.mock(
  '@/hooks/agent/use-open-agent-conversation/use-open-agent-conversation',
  () => ({ useOpenAgentConversation: () => openConversation }),
);

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ listOpportunities, findAllPage }),
}));

vi.mock('@ui/navigation/pagination/auto-pagination/AutoPagination', () => ({
  default: ({
    showTotal,
    totalLabel,
    totals,
  }: {
    showTotal?: boolean;
    totalLabel?: string;
    totals?: { totalDocs: number; totalPages: number };
  }) => (
    <div
      data-show-total={String(showTotal)}
      data-total-docs={totals?.totalDocs}
      data-total-pages={totals?.totalPages}
      data-testid="opportunities-pagination"
    >
      {totalLabel}
    </div>
  ),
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
  useWorkflowExecutions: () => ({
    cancelExecution: vi.fn(),
    pageTotals: { totalDocs: 42, totalPages: 3 },
    executions: [
      {
        completedAt: '2026-03-26T10:15:00.000Z',
        createdAt: '2026-03-26T10:00:00.000Z',
        creditsUsed: 6,
        durationMs: 18000,
        id: 'execution-1',
        metadata: {
          actualModel: 'google/gemini-2.5-flash',
          requestedModel: 'openai/gpt-5.6-terra',
          strategyId: 'strategy-1',
        },
        nodeResults: [],
        organizationId: 'org-1',
        startedAt: '2026-03-26T10:01:00.000Z',
        status: 'COMPLETED',
        updatedAt: '2026-03-26T10:15:00.000Z',
      },
    ],
    isLoading: false,
    refresh: vi.fn(),
    stats: {
      active: 0,
      completed: 1,
      failed: 0,
      total: 1,
      totalCredits: 6,
    },
  }),
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: (...args: unknown[]) => useQueryMock(...args),
  useQueryClient: vi.fn(() => ({
    setQueryData: vi.fn(),
  })),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({
      error: vi.fn(),
      success: vi.fn(),
    }),
  },
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'brand-one', orgSlug: 'org-one' }),
  usePathname: () => '/org-one/brand-one/automation/agents/strategy-1',
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => ({
    get: (key: string) =>
      key === 'opportunity'
        ? 'opp-1'
        : key === 'page'
          ? searchState.page
          : null,
  }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    label,
    overflow,
    right,
  }: {
    children: ReactNode;
    label: string;
    overflow?: ReactNode;
    right?: ReactNode;
  }) => (
    <section>
      <h1>{label}</h1>
      {overflow}
      <div data-testid="header-controls">{right}</div>
      {children}
    </section>
  ),
}));

vi.mock('@ui/kpi/kpi-section/KPISection', () => ({
  default: ({
    title,
    items,
  }: {
    title: string;
    items: { label: string; value: ReactNode }[];
  }) => (
    <div>
      {title}
      {items.map((item) => (
        <span key={item.label}>{item.value}</span>
      ))}
    </div>
  ),
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({
    asChild,
    children,
    icon,
    isDisabled,
    label,
    onClick,
  }: {
    asChild?: boolean;
    children?: ReactNode;
    icon?: ReactNode;
    isDisabled?: boolean;
    label?: ReactNode;
    onClick?: () => void;
  }) =>
    asChild ? (
      (children ?? null)
    ) : (
      <button disabled={isDisabled} onClick={onClick} type="button">
        {icon}
        {label}
      </button>
    ),
}));

// Flattened like the other collection-actions consumers: the real Radix
// dropdown needs pointer events jsdom does not implement.
vi.mock('@ui/layout/subbar-overflow-menu/SubbarOverflowMenu', () => ({
  default: ({
    actions,
  }: {
    actions: Array<{ id: string; label: string; onSelect?: () => void }>;
  }) => (
    <div data-testid="header-menu">
      {actions.map((action) => (
        <button key={action.id} onClick={action.onSelect} type="button">
          {action.label}
        </button>
      ))}
    </div>
  ),
}));

const baseStrategy = {
  agentType: 'general',
  autonomyMode: AgentAutonomyMode.AUTO_PUBLISH,
  brandId: 'brand-1',
  consecutiveFailures: 0,
  creditsUsedThisWeek: 9,
  creditsUsedToday: 3,
  dailyCreditBudget: 20,
  id: 'strategy-1',
  isActive: true,
  label: 'Content agent',
  runHistory: [],
  weeklyCreditBudget: 100,
};

function mockQueries(overrides: {
  strategy?: Partial<typeof baseStrategy> &
    Pick<Partial<AgentStrategy>, 'minCreditThreshold' | 'pauseReason'>;
  pending?: number;
}) {
  useQueryMock.mockImplementation(({ queryKey }: { queryKey: string[] }) => ({
    data:
      queryKey[0] === 'agent-strategy'
        ? { ...baseStrategy, ...overrides.strategy }
        : queryKey[0] === 'agent-opportunities'
          ? paginatedResponse(
              [
                {
                  decisionReason:
                    'Trend watcher matched a current platform trend.',
                  expectedTrafficScore: 89,
                  id: 'opp-1',
                  sourceType: 'trend',
                  status: 'queued',
                  topic: 'AI launch hooks',
                },
              ],
              { totalDocs: 61, totalPages: 5 },
            )
          : queryKey[0] === 'agent-pending-review'
            ? (overrides.pending ?? 0)
            : queryKey[0] === 'agent-performance'
              ? undefined
              : [],
    isLoading: false,
    refetch: vi.fn(),
  }));
}

describe('AgentDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchState.page = null;
    mockQueries({});
  });

  it('keys every agent query by organization, brand, and agent', () => {
    render(<AgentDetailPage agentId="strategy-1" />);
    for (const resource of [
      'agent-strategy',
      'agent-opportunities',
      'agent-pending-review',
    ]) {
      expect(useQueryMock).toHaveBeenCalledWith(
        expect.objectContaining({
          queryKey: expect.arrayContaining([
            resource,
            'org-1',
            'brand-1',
            'strategy-1',
          ]),
        }),
      );
    }
  });

  it('shows the earned auto-publish settings for the agent', () => {
    render(<AgentDetailPage agentId="strategy-1" />);
    expect(screen.getByTestId('agent-publish-policy')).toHaveTextContent(
      'strategy-1',
    );
  });

  it('shows a strategy request failure separately from not found', () => {
    useQueryMock.mockImplementation(() => ({
      isError: true,
      isLoading: false,
      refetch: vi.fn(),
    }));
    render(<AgentDetailPage agentId="strategy-1" />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not load this agent.',
    );
    expect(screen.queryByText(/Agent not found/)).not.toBeInTheDocument();
  });

  it('links back to the agents list when the agent does not exist', () => {
    useQueryMock.mockImplementation(({ queryKey }: { queryKey: string[] }) => ({
      data: queryKey[0] === 'agent-strategy' ? null : undefined,
      isError: false,
      isLoading: false,
      refetch: vi.fn(),
    }));
    render(<AgentDetailPage agentId="missing" />);
    expect(screen.getByText('Agent not found.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to agents' })).toBeVisible();
  });

  it('shows exactly one primary button — Run now — with the rest in the overflow menu', () => {
    render(<AgentDetailPage agentId="strategy-1" />);

    const labels = (testId: string) =>
      within(screen.getByTestId(testId))
        .getAllByRole('button')
        .map((button) => button.textContent);
    expect(labels('header-controls')).toEqual(['Run now']);
    expect(labels('header-menu')).toEqual([
      'Run workflow',
      'Edit agent',
      'Deactivate',
    ]);
    expect(screen.getByTestId('header-controls')).toHaveTextContent(
      /^Run now$/,
    );
  });

  it('names the agent once and states each fact once', () => {
    render(<AgentDetailPage agentId="strategy-1" />);

    expect(screen.getAllByText('Content agent')).toHaveLength(1);
    expect(screen.getAllByText('Auto-Publish')).toHaveLength(1);
  });

  it.each([
    [{ isActive: true }, 'Active'],
    [{ isActive: false }, 'Inactive'],
    [
      { isActive: true, pauseReason: 'insufficient_credits' as const },
      'Paused: usage running low',
    ],
  ])('shows the status among the facts for %o', (strategy, status) => {
    mockQueries({ strategy });
    render(<AgentDetailPage agentId="strategy-1" />);

    expect(screen.getByTestId('record-fact-line')).toHaveTextContent(
      new RegExp(`^Status${status}·`),
    );
  });

  it('opens agent changes in the agent conversation', () => {
    render(<AgentDetailPage agentId="strategy-1" />);

    fireEvent.click(screen.getByRole('button', { name: 'Edit agent' }));
    expect(openConversation).toHaveBeenCalledWith(
      'Update the content agent "Content agent" (id: strategy-1). Brand id: brand-1.',
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows opportunity context when opened from the publishing inbox', () => {
    render(<AgentDetailPage agentId="strategy-1" />);

    expect(screen.getByText('Review context')).toBeInTheDocument();
    // Once as the requested opportunity, once as a row of the open list.
    expect(screen.getAllByText('AI launch hooks')).toHaveLength(2);
    expect(
      screen.getByText('Trend watcher matched a current platform trend.'),
    ).toBeInTheDocument();
    expect(screen.getByText('89')).toBeInTheDocument();
  });

  it('lists the open opportunities with a server-side pager', () => {
    render(<AgentDetailPage agentId="strategy-1" />);

    expect(screen.getByTestId('agent-opportunity-opp-1')).toHaveTextContent(
      'AI launch hooks',
    );
    const pager = screen.getByTestId('opportunities-pagination');
    expect(pager).toHaveTextContent('opportunities');
    expect(pager).toHaveAttribute('data-show-total', 'true');
    expect(pager).toHaveAttribute('data-total-docs', '61');
    expect(pager).toHaveAttribute('data-total-pages', '5');
  });

  it('fetches the page named by ?page= with a cancellable request', async () => {
    searchState.page = '3';
    listOpportunities.mockResolvedValue(paginatedResponse([]));
    render(<AgentDetailPage agentId="strategy-1" />);

    const options = useQueryMock.mock.calls
      .map(
        ([args]) =>
          args as {
            queryFn: (context: { signal: AbortSignal }) => Promise<unknown>;
            queryKey: unknown[];
          },
      )
      .find(({ queryKey }) => queryKey[0] === 'agent-opportunities');
    expect(options?.queryKey).toContain(3);

    const { signal } = new AbortController();
    await options?.queryFn({ signal });

    expect(listOpportunities).toHaveBeenCalledWith(
      'strategy-1',
      { limit: ITEMS_PER_PAGE, page: 3 },
      signal,
    );
  });

  it('shows the known facts on one line, omitting the unknown brand', () => {
    render(<AgentDetailPage agentId="strategy-1" />);

    const factLine = screen.getByTestId('record-fact-line');
    expect(factLine).toHaveTextContent('Autonomy');
    expect(factLine).toHaveTextContent('Auto-Publish');
    expect(factLine).toHaveTextContent('Daily limit used');
    expect(factLine).not.toHaveTextContent('Brand');
  });

  it('hides Needs you when nothing needs the viewer', () => {
    render(<AgentDetailPage agentId="strategy-1" />);

    expect(
      screen.queryByRole('heading', { name: 'Needs you' }),
    ).not.toBeInTheDocument();
  });

  it('surfaces consecutive run failures in Needs you with a link to Runs', () => {
    mockQueries({ strategy: { consecutiveFailures: 3 } });
    render(<AgentDetailPage agentId="strategy-1" />);

    expect(
      screen.getByRole('heading', { name: 'Needs you' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View runs' })).toHaveAttribute(
      'href',
      '/org-one/brand-one/automation/runs',
    );
  });

  it('says the agent is waiting for credits, with a top-up link and no credit number', () => {
    mockQueries({
      strategy: {
        isActive: true,
        minCreditThreshold: 75,
        pauseReason: 'insufficient_credits',
      },
    });
    render(<AgentDetailPage agentId="strategy-1" />);

    expect(screen.getByText('Paused: usage running low')).toBeInTheDocument();
    expect(screen.queryByText(/\b75\b/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Top up' })).toHaveAttribute(
      'href',
      expect.stringContaining('settings=organization%2Fcredits'),
    );
  });

  it('reads the complete pending total for the member’s selected brand from the server', async () => {
    render(<AgentDetailPage agentId="strategy-1" />);
    const request = useQueryMock.mock.calls.find(
      ([query]) => query.queryKey[0] === 'agent-pending-review',
    )?.[0];
    expect(request).toBeDefined();
    expect(
      await request.queryFn({ signal: new AbortController().signal }),
    ).toBe(72);
  });
  it('shows the server review count beyond the first page and total executions', () => {
    mockQueries({ pending: 72 });
    render(<AgentDetailPage agentId="strategy-1" />);

    expect(screen.getByText(/72/)).toBeVisible();
    expect(screen.getByText('42')).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Review content' }),
    ).toHaveAttribute('href', '/org-one/brand-one/publishing/approvals');
  });

  it('does not show a review link when the authorized total is zero', () => {
    mockQueries({ pending: 0 });
    render(<AgentDetailPage agentId="strategy-1" />);

    expect(
      screen.queryByRole('heading', { name: 'Needs you' }),
    ).not.toBeInTheDocument();
  });

  it('renders the merged Activity section instead of separate work, performance and run sections', () => {
    render(<AgentDetailPage agentId="strategy-1" />);

    expect(screen.getByTestId('agent-activity-section')).toBeInTheDocument();
  });

  it('shows the latest report on the agent home', () => {
    render(<AgentDetailPage agentId="strategy-1" />);

    expect(screen.getByTestId('agent-latest-report')).toBeInTheDocument();
  });
});
