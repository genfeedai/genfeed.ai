import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  render as renderWithTestingLibrary,
  screen,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import AgentActivitySection from './AgentActivitySection';

const mocks = vi.hoisted(() => ({
  posts: {
    isError: false,
    isLoading: false,
    hasOlderPosts: false,
    posts: [] as Array<Record<string, unknown>>,
  },
  performance: {
    isReportsError: false,
    isReportsLoading: false,
    isSnapshotError: false,
    isSnapshotLoading: false,
    reports: [] as Array<Record<string, unknown>>,
    snapshot: undefined as Record<string, unknown> | undefined,
  },
}));

vi.mock('./use-agent-detail-posts', () => ({
  useAgentDetailPosts: () => mocks.posts,
}));

vi.mock('./use-agent-performance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./use-agent-performance')>()),
  useAgentPerformance: () => mocks.performance,
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/org/brand${path}` }),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    ({
      activate: 'Activate',
      activity: 'Activity',
      activityDailyReport: 'Daily report',
      activityEmpty: 'No activity yet',
      activityExecution: `Execution — ${values?.status}`,
      activityFilterAll: 'All activity',
      all: 'All',
      clear: 'Clear filters',
      menu: 'Filters',
      activityFilterType: 'Type',
      activityFilterContent: 'Content',
      activityFilterReports: 'Reports',
      activityFilterRuns: 'Runs',
      activityLoading: 'Loading activity…',
      activityRunBudgetExhausted: 'Run stopped — budget exhausted',
      activityRunCompleted: 'Run completed',
      activityRunFailed: 'Run failed',
      activityRunGenerated: `${values?.count} generated`,
      activityViewAction: 'View',
      activityWeeklyReport: 'Weekly report',
      contentError: 'Could not load agent content.',
      counts: `${values?.generated} generated · ${values?.published} published`,
      engagement: `${values?.impressions} impressions · ${values?.clicks} clicks · ${values?.visits} visits`,
      executionsError: 'Could not load agent executions.',
      partialSample: `Partial sample: ${values?.postsSampled} of ${values?.matchedPosts} posts`,
      performanceError: 'Could not load agent performance.',
      platformNotSet: 'Platform not set',
      postMeta: `${values?.platform} · ${values?.state}`,
      postMetaPending: `${values?.platform} · ${values?.state} · Pending review`,
      reportError: 'Could not load daily report.',
      unavailable: 'Unavailable',
      untitledPost: 'Untitled post',
    })[key] ?? key,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ orgId: 'org', userId: 'member' }),
}));
vi.mock('@hooks/auth/use-authed-query/use-authed-query', () => ({
  viewerKeyPart: (user: string, org: string) => ({ viewer: [user, org] }),
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ organizationId: 'org', brandId: 'assigned' }),
  isCollectionFetchReady: () => true,
  toBrandListParams: () => ({ brandId: 'assigned' }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    findAllPage: async ({
      brandId,
      page,
      agentStrategyId,
    }: {
      brandId: string;
      page: number;
      agentStrategyId: string;
    }) => ({
      items:
        brandId === 'assigned' && agentStrategyId === 'agent-1' && page === 2
          ? [
              { id: 'p0', label: 'Older copy' },
              {
                id: 'older',
                label: 'Older post',
                createdAt: '2026-01-03T00:00:00.000Z',
              },
            ]
          : [],
      totalPages: 2,
    }),
    listReports: async (id: string, { page }: { page: number }) =>
      id === 'agent-1' && page === 2
        ? [
            {
              id: 'daily',
              periodEnd: '2026-01-02T00:00:00.000Z',
              reportType: 'daily',
              generatedCount: 1,
              publishedCount: 0,
            },
          ]
        : [],
    list: async ({
      strategyId,
      brandId,
      page,
    }: {
      strategyId: string;
      brandId: string;
      page: number;
    }) => ({
      items:
        strategyId === 'agent-1' && brandId === 'assigned' && page === 2
          ? [
              {
                id: 'past-run',
                status: 'completed',
                createdAt: '2026-01-01T00:00:00.000Z',
              },
            ]
          : [],
      totalPages: 2,
    }),
  }),
}));
function render(children: ReactNode) {
  return renderWithTestingLibrary(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {children}
    </QueryClientProvider>,
  );
}

const baseProps = {
  agentId: 'agent-1',
  executions: [] as IWorkflowExecution[],
  isExecutionsError: false,
  isExecutionsLoading: false,
  runHistory: [],
};

describe('AgentActivitySection', () => {
  it('shows a failed visible source without claiming the activity is empty', () => {
    mocks.posts.isError = true;
    render(<AgentActivitySection {...baseProps} />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not load agent content.',
    );
    expect(screen.queryByText('No activity yet')).not.toBeInTheDocument();
  });

  beforeEach(() => {
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();

    mocks.posts = {
      hasOlderPosts: false,
      isError: false,
      isLoading: false,
      posts: [],
    };
    mocks.performance = {
      isReportsError: false,
      isReportsLoading: false,
      isSnapshotError: false,
      isSnapshotLoading: false,
      reports: [],
      snapshot: undefined,
    };
  });

  it('loads older authorized pages together in date order without replacing newer records', async () => {
    const user = userEvent.setup();
    mocks.posts.hasOlderPosts = true;
    mocks.posts.posts = Array.from({ length: 50 }, (_, i) => ({
      id: `p${i}`,
      createdAt: '2026-01-05T00:00:00.000Z',
      label: `Latest ${i}`,
      status: 'draft',
    }));
    mocks.performance.reports = Array.from({ length: 20 }, (_, i) => ({
      id: `r${i}`,
      periodEnd: '2026-01-04T00:00:00.000Z',
      reportType: 'weekly',
      generatedCount: 0,
      publishedCount: 0,
    }));
    render(<AgentActivitySection {...baseProps} hasOlderExecutions />);
    await user.click(screen.getByRole('button', { name: 'loadOlder' }));
    const post = await screen.findByText('Older post');
    const report = await screen.findByText('Daily report');
    const execution = await screen.findByText(/^Execution — /);
    expect(screen.getByText('Latest 0')).toBeVisible();
    expect(screen.queryByText('Older copy')).toBeNull();
    expect(
      post.compareDocumentPosition(report) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      report.compareDocumentPosition(execution) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'loadOlder' })).toBeNull();
  });
  it('renders exactly one filter control governing the whole merged feed', () => {
    render(<AgentActivitySection {...baseProps} />);

    expect(screen.getAllByRole('button', { name: /^Filters/ })).toHaveLength(1);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('merges content, reports and runs into one feed sorted newest first', () => {
    mocks.posts = {
      hasOlderPosts: false,
      isError: false,
      isLoading: false,
      posts: [
        {
          createdAt: '2026-01-01T00:00:00.000Z',
          id: 'post-1',
          label: 'Oldest post',
          status: 'draft',
          targetExecutionState: 'published',
        },
      ],
    };
    mocks.performance = {
      isReportsError: false,
      isReportsLoading: false,
      isSnapshotError: false,
      isSnapshotLoading: false,
      reports: [
        {
          allocationChanges: [],
          creditsSpent: 1,
          generatedCount: 1,
          id: 'report-1',
          periodEnd: '2026-01-03T00:00:00.000Z',
          periodStart: '2026-01-02T00:00:00.000Z',
          publishedCount: 1,
          reportType: 'daily',
        },
      ],
      snapshot: undefined,
    };

    render(
      <AgentActivitySection
        {...baseProps}
        runHistory={[
          {
            completedAt: '2026-01-02T00:05:00.000Z',
            contentGenerated: 1,
            creditsUsed: 2,
            startedAt: '2026-01-02T00:00:00.000Z',
            status: 'completed',
          },
        ]}
      />,
    );

    // Newest first: the report (Jan 3) precedes the run (Jan 2), which
    // precedes the post (Jan 1) — verified by DOM order since ListRow
    // titles are plain text, not headings.
    const titles = ['Daily report', 'Run completed', 'Oldest post'];
    const positions = titles.map((title) => screen.getByText(title));
    for (let index = 0; index < positions.length - 1; index += 1) {
      expect(
        positions[index].compareDocumentPosition(positions[index + 1]) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it('narrows the feed to Content only', async () => {
    const user = userEvent.setup();
    mocks.posts = {
      hasOlderPosts: false,
      isError: false,
      isLoading: false,
      posts: [
        {
          createdAt: '2026-01-01T00:00:00.000Z',
          id: 'post-1',
          label: 'A post',
          status: 'draft',
          targetExecutionState: 'published',
        },
      ],
    };

    render(
      <AgentActivitySection
        {...baseProps}
        runHistory={[
          {
            completedAt: '2026-01-02T00:05:00.000Z',
            contentGenerated: 1,
            creditsUsed: 2,
            startedAt: '2026-01-02T00:00:00.000Z',
            status: 'completed',
          },
        ]}
      />,
    );

    expect(screen.getByText('A post')).toBeInTheDocument();
    expect(screen.getByText('Run completed')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Filters/ }));
    screen.getByRole('menuitem', { name: /^Type/ }).focus();
    await user.keyboard('{ArrowRight}');
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'Content' }),
    );

    expect(screen.getByText('A post')).toBeInTheDocument();
    expect(screen.queryByText('Run completed')).not.toBeInTheDocument();
  });

  it('shows the empty state when every source has resolved with nothing', () => {
    render(<AgentActivitySection {...baseProps} />);

    expect(screen.getByText('No activity yet')).toBeInTheDocument();
  });

  it('shows a loading state instead of the empty state while a relevant source is still loading', () => {
    mocks.posts = {
      hasOlderPosts: false,
      isError: false,
      isLoading: true,
      posts: [],
    };

    render(<AgentActivitySection {...baseProps} />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading activity…');
    expect(screen.queryByText('No activity yet')).not.toBeInTheDocument();
  });

  it('warns when the performance metrics are a truncated sample', () => {
    mocks.performance = {
      ...mocks.performance,
      snapshot: {
        clicks: 0,
        creditsSpent: 1,
        generatedCount: 300,
        impressions: 0,
        publishedCount: 280,
        sampling: {
          matchedMeasurements: 900,
          matchedPosts: 300,
          measurementsSampled: 250,
          postsSampled: 250,
          truncated: true,
        },
      },
    };

    render(<AgentActivitySection {...baseProps} />);

    expect(
      screen.getByText('Partial sample: 250 of 300 posts'),
    ).toBeInTheDocument();
  });

  it('keeps each source error visible inside the merged view', () => {
    mocks.posts = {
      hasOlderPosts: false,
      isError: true,
      isLoading: false,
      posts: [],
    };
    mocks.performance = {
      isReportsError: true,
      isReportsLoading: false,
      isSnapshotError: false,
      isSnapshotLoading: false,
      reports: [],
      snapshot: undefined,
    };

    render(<AgentActivitySection {...baseProps} isExecutionsError />);

    expect(
      screen.getByText('Could not load agent content.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Could not load daily report.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Could not load agent executions.'),
    ).toBeInTheDocument();
  });

  it('still surfaces routed model metadata for a mixed actual/requested execution', () => {
    const executions = [
      {
        completedAt: '2026-03-26T10:15:00.000Z',
        createdAt: '2026-03-26T10:00:00.000Z',
        creditsUsed: 6,
        durationMs: 18000,
        id: 'execution-1',
        metadata: {
          actualModel: 'google/gemini-2.5-flash',
          requestedModel: 'openai/gpt-5.6-terra',
        },
        nodeResults: [],
        organizationId: 'org-1',
        startedAt: '2026-03-26T10:01:00.000Z',
        status: 'COMPLETED',
        updatedAt: '2026-03-26T10:15:00.000Z',
      },
    ] as unknown as IWorkflowExecution[];

    render(<AgentActivitySection {...baseProps} executions={executions} />);

    expect(
      screen.getByText('google/gemini-2.5-flash via openai/gpt-5.6-terra'),
    ).toBeInTheDocument();
  });

  it('names a run that waits for an approval, not a running one', () => {
    const run = {
      createdAt: '2026-03-26T10:00:00.000Z',
      nodeResults: [],
      status: 'RUNNING',
    };
    const executions = [
      {
        ...run,
        id: 'execution-waiting',
        metadata: { pendingApproval: { nodeId: 'finalCheck' } },
      },
      { ...run, id: 'execution-running', metadata: {} },
    ] as unknown as IWorkflowExecution[];

    render(<AgentActivitySection {...baseProps} executions={executions} />);

    expect(
      screen.getByText('Execution — statusAwaitingApproval'),
    ).toBeInTheDocument();
    expect(screen.getByText('Execution — statusRunning')).toBeInTheDocument();
  });
});
