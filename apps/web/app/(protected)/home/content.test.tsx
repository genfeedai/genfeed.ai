// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { queryClientWrapper } from '@app-tests/query-client.harness';
import {
  AgentFailureReason,
  CredentialPlatform,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import type {
  ICredential,
  IWorkflowExecution,
} from '@genfeedai/contracts/interfaces';
import type { OverviewBootstrapPayload } from '@services/auth/auth.service';
import {
  fireEvent,
  render as renderView,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrandPerformanceOverviewProps } from '@/features/home/props/operational-home-sections.props';

type ReviewInboxItem =
  OverviewBootstrapPayload['reviewInbox']['recentItems'][number];

const mocks = vi.hoisted(() => ({
  pathname: '/acme/moonrise/workspace/overview',
  collectionBrandId: 'brand_1' as string | undefined,
  accessState: { organizationId: 'org_1' } as {
    organizationId?: string;
  } | null,
  cancelExecution: vi.fn(async () => undefined),
  superAdmin: false,
  resolveFailure: vi.fn(),
  executions: [] as IWorkflowExecution[],
  reviewInboxReadyCount: 0,
  executionsRefresh: vi.fn(async () => undefined),
  executionsIsError: false,
  executionsIsLoading: false,
  brandRefresh: vi.fn(async () => undefined),
  loggerError: vi.fn(),
  notificationsError: vi.fn(),
  brandState: {
    brands: [
      {
        organization: { slug: 'acme' },
        organizationId: 'org_1',
        slug: 'moonrise',
      },
    ],
    credentials: [],
    credentialsError: null,
    credentialsLoading: false,
    organizationId: 'org_1',
    refreshBrands: vi.fn(async () => undefined),
    selectedBrand: {
      organization: { slug: 'acme' },
      organizationId: 'org_1',
      slug: 'moonrise',
    },
  } as {
    brands: Array<{
      organization?: { slug?: string };
      organizationId?: string;
      slug?: string;
    }>;
    credentials: ICredential[];
    credentialsError: Error | null;
    credentialsLoading: boolean;
    organizationId: string;
    refreshBrands: () => Promise<void>;
    selectedBrand: {
      organization?: { slug?: string };
      organizationId?: string;
      slug?: string;
    } | null;
  },
  overviewRefresh: vi.fn(async () => undefined),
  overviewIsError: false,
  overviewIsLoading: false,
  reviewInboxRecentItems: [] as ReviewInboxItem[],
  translate: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({}),
  usePathname: () => mocks.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => mocks.brandState,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: (factory: (token: string) => unknown) => async () =>
    factory('token-1'),
}));

vi.mock('@/hooks/auth/use-is-super-admin/use-is-super-admin', () => ({
  useIsSuperAdmin: () => mocks.superAdmin,
}));

vi.mock('@services/automation/workflow-executions.service', () => ({
  WorkflowExecutionsService: {
    getInstance: () => ({ setAdminFailureResolved: mocks.resolveFailure }),
  },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.notificationsError }),
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: mocks.loggerError },
}));

vi.mock('@providers/access-state/access-state.provider', () => ({
  useAccessState: () => ({ accessState: mocks.accessState }),
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({
    brandId: mocks.collectionBrandId,
    isReady: true,
    organizationId: 'org_1',
    pageScope: mocks.collectionBrandId ? 'brand' : 'org',
  }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  const { createTranslator } =
    await vi.importActual<typeof import('next-intl')>('next-intl');
  const { default: common } = await import('../../../messages/en/common.json');
  const translateCommon = createTranslator({ locale: 'en', messages: common });
  mocks.translate.mockImplementation(translateCommon);
  return {
    useTranslations: (namespace: string) =>
      namespace === 'common'
        ? mocks.translate
        : translateFromCatalog(namespace),
  };
});

vi.mock('@/hooks/data/overview/use-overview-bootstrap', () => ({
  useOverviewBootstrap: () => ({
    activeRuns: [],
    analytics: { pendingPosts: 0 },
    error: null,
    isError: mocks.overviewIsError,
    isLoading: mocks.overviewIsLoading,
    refresh: mocks.overviewRefresh,
    reviewInbox: {
      approvedCount: 0,
      changesRequestedCount: 0,
      pendingCount: 0,
      readyCount: mocks.reviewInboxReadyCount,
      recentItems: mocks.reviewInboxRecentItems,
      rejectedCount: 0,
    },
    runs: [],
    stats: null,
    timeSeriesData: [],
  }),
}));

vi.mock('@/hooks/data/workflow-executions/use-workflow-executions', () => ({
  useWorkflowExecutions: () => ({
    cancelExecution: mocks.cancelExecution,
    executions: mocks.executions,
    isError: mocks.executionsIsError,
    isLoading: mocks.executionsIsLoading,
    refresh: mocks.executionsRefresh,
    stats: {
      active: 0,
      completed: 0,
      failed: 0,
      total: 0,
      completedToday: 0,
      failedToday: 0,
      totalCredits: 0,
    },
  }),
}));

// Its own spec covers what it shows; here only what the page hands it.
vi.mock('@/features/home/brand-performance-overview', () => ({
  default: ({
    brandId,
    credentials,
    isCredentialsReady,
  }: BrandPerformanceOverviewProps) => (
    <div
      data-brand={brandId}
      data-ready={isCredentialsReady}
      data-testid="performance"
    >
      {credentials.map(({ externalName, id }) => externalName ?? id).join(', ')}
    </div>
  ),
}));

const { default: OperationalHomeContent } = await import('./content');

/** Each render gets its own cache unless a spec passes a shared wrapper. */
function render(ui: ReactElement) {
  return renderView(ui, { wrapper: queryClientWrapper() });
}

function buildReviewItem(id: string): ReviewInboxItem {
  return {
    turboRunId: 'turbo_run_1',
    createdAt: '2026-08-08T12:00:00.000Z',
    format: 'image',
    id,
    platform: 'instagram',
    postId: `post_${id}`,
    reviewDecision: 'unset',
    status: 'ready',
    summary: `Review ${id}`,
  };
}

// Every app is on offer, so no entry point is hidden.
vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useHasAppsBeyondDashboard: () => true,
  useIsAppAvailable: () => true,
  useIsHrefAvailable: () => () => true,
}));

describe('OperationalHomeContent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mocks.pathname = '/acme/moonrise/workspace/overview';
    mocks.accessState = { organizationId: 'org_1' };
    mocks.collectionBrandId = 'brand_1';
    mocks.executions = [];
    mocks.executionsIsError = false;
    mocks.executionsIsLoading = false;
    mocks.brandState.brands = [
      {
        organization: { slug: 'acme' },
        organizationId: 'org_1',
        slug: 'moonrise',
      },
    ];
    mocks.brandState.organizationId = 'org_1';
    mocks.brandState.credentials = [];
    mocks.brandState.credentialsError = null;
    mocks.brandState.credentialsLoading = false;
    mocks.brandState.refreshBrands = mocks.brandRefresh;
    mocks.brandState.selectedBrand = {
      organization: { slug: 'acme' },
      organizationId: 'org_1',
      slug: 'moonrise',
    };
    mocks.overviewIsError = false;
    mocks.overviewIsLoading = false;
    mocks.reviewInboxRecentItems = [];
    mocks.superAdmin = false;
    mocks.reviewInboxReadyCount = 0;
  });

  it('renders the operational home without a connection card', async () => {
    render(<OperationalHomeContent />);

    expect(screen.queryByRole('main')).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Operational home' }),
    ).toHaveClass('sr-only');
    expect(
      await screen.findByTestId('operational-home-sections'),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('operational-home-unconfigured'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('operational-home-connected'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /Connect Genfeed/ }),
    ).not.toBeInTheDocument();
  });

  it('renders missing-organization recovery inside the existing shell landmark', () => {
    mocks.accessState = null;
    mocks.brandState.brands = [];
    mocks.brandState.organizationId = '';
    mocks.brandState.selectedBrand = null;

    render(<OperationalHomeContent />);

    expect(screen.queryByRole('main')).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        name: 'Operational home needs an organization',
      }),
    ).toBeInTheDocument();
  });

  it('shows the results of the brand below the attention queue', () => {
    render(<OperationalHomeContent />);

    const [queue, performance] = screen.getByTestId(
      'operational-home-sections',
    ).children;
    expect(queue).toBe(screen.getByTestId('operational-home-needs-you'));
    expect(performance).toBe(screen.getByTestId('performance'));
    expect(performance).toHaveAttribute('data-brand', 'brand_1');
    expect(performance).toHaveAttribute('data-ready', 'true');
  });

  it.each([
    ['load', { credentialsLoading: true }],
    ['fail to load', { credentialsError: new Error('unavailable') }],
  ])('does not call a brand empty while its accounts %s', (_, state) => {
    Object.assign(mocks.brandState, state);

    render(<OperationalHomeContent />);

    expect(screen.getByTestId('performance')).toHaveAttribute(
      'data-ready',
      'false',
    );
  });

  it('points at brand setup and shows no results when no brand is available', () => {
    mocks.pathname = '/acme/~/workspace/overview';
    mocks.executionsIsLoading = true;
    mocks.brandState.brands = [
      { organization: { slug: 'acme' }, organizationId: 'org_1' },
    ];
    mocks.brandState.selectedBrand = mocks.brandState.brands[0] ?? null;

    render(<OperationalHomeContent />);

    const queue = within(screen.getByTestId('operational-home-needs-you'));
    expect(queue.queryByRole('status')).not.toBeInTheDocument();
    expect(
      queue.getByRole('link', { name: 'Attention queue' }),
    ).toHaveAttribute(
      'href',
      '/acme/~/workspace/overview?settings=organization%2Fbrands',
    );
    expect(screen.queryByTestId('performance')).not.toBeInTheDocument();
  });

  it('keeps the results on screen when the queue fails, and retries it', () => {
    mocks.overviewIsError = true;

    render(<OperationalHomeContent />);

    expect(
      screen.getByText(/Approval state is temporarily unavailable/),
    ).toBeInTheDocument();
    expect(screen.getByTestId('performance')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mocks.overviewRefresh).toHaveBeenCalledTimes(1);
    expect(mocks.brandRefresh).toHaveBeenCalledTimes(1);
  });

  it('shows the needs-you skeleton while overview data is loading', () => {
    mocks.overviewIsLoading = true;

    render(<OperationalHomeContent />);

    expect(
      within(screen.getByTestId('operational-home-needs-you')).getByTestId(
        'skeleton-card',
      ),
    ).toBeInTheDocument();
  });

  it('leads with actionable work instead of repeating counters', () => {
    render(<OperationalHomeContent />);
    expect(
      screen.queryByTestId('operational-home-metrics'),
    ).not.toBeInTheDocument();
    const sections = screen.getByTestId('operational-home-sections');
    expect(sections.firstElementChild).toHaveAttribute(
      'data-testid',
      'operational-home-needs-you',
    );
  });

  it('keeps decided review items out of the attention queue', () => {
    mocks.reviewInboxRecentItems = [
      {
        ...buildReviewItem('item_1'),
        reviewDecision: 'approved',
        status: 'approved',
      },
    ];

    render(<OperationalHomeContent />);

    const needsYou = screen.getByTestId('operational-home-needs-you');
    expect(
      within(needsYou).queryByRole('button', { name: 'Approve' }),
    ).not.toBeInTheDocument();
    expect(needsYou).toHaveTextContent('Nothing is waiting for review.');
  });

  it('keeps an empty attention queue on the neutral card frame', () => {
    render(<OperationalHomeContent />);

    const needsYou = screen.getByTestId('operational-home-needs-you');
    const frame = needsYou.querySelector(
      '[data-slot="workspace-surface-body"]',
    );
    expect(frame).toHaveClass('bg-card');
    expect(
      within(needsYou).queryByTestId('operational-home-needs-you-count'),
    ).not.toBeInTheDocument();
  });

  it('shows every waiting review as one row', () => {
    mocks.reviewInboxRecentItems = Array.from({ length: 7 }, (_, index) =>
      buildReviewItem(`item_${index + 1}`),
    );
    mocks.reviewInboxReadyCount = 12;

    render(<OperationalHomeContent />);

    const needsYou = screen.getByTestId('operational-home-needs-you');
    const queue = within(needsYou);
    expect(queue.getAllByTestId('operational-home-needs-you-row')).toHaveLength(
      1,
    );
    expect(queue.getByText('12 posts are ready to review')).toBeVisible();
    // The number counts problems, not posts.
    expect(
      queue.getByTestId('operational-home-needs-you-count'),
    ).toHaveTextContent('1');
    expect(needsYou).toHaveTextContent('1 item needs attention');
    expect(queue.getByRole('link', { name: 'Review' })).toHaveAttribute(
      'href',
      '/acme/moonrise/publishing/approvals',
    );
  });

  it('puts failed runs and lost accounts before reviews on a neutral frame', () => {
    mocks.reviewInboxRecentItems = [buildReviewItem('item_1')];
    mocks.executions = [
      {
        id: 'exec_1',
        status: WorkflowExecutionStatus.FAILED,
        createdAt: '2026-09-24T12:01:00Z',
        error: 'Provider rejected the prompt',
        workflow: { label: 'Daily trends digest' },
      },
    ] as IWorkflowExecution[];
    mocks.brandState.credentials = [
      {
        id: 'cred_lapsed',
        brandId: 'brand_1',
        platform: CredentialPlatform.TWITTER,
        externalName: 'Lapsed Account',
        externalId: 'profile_2',
        isConnected: false,
      } as ICredential,
    ];

    render(<OperationalHomeContent />);

    const needsYou = screen.getByTestId('operational-home-needs-you');
    expect(
      within(needsYou).getByTestId('operational-home-needs-you-count'),
    ).toHaveTextContent('3');
    expect(
      needsYou.querySelector('[data-slot="workspace-surface-body"]'),
    ).toHaveClass('bg-card', 'shadow-border');
    const [failedRow, credentialRow, reviewRow] = within(
      needsYou,
    ).getAllByTestId('operational-home-needs-you-row');
    expect(failedRow).toHaveTextContent('Daily trends digest failed');
    expect(credentialRow).toHaveTextContent(
      'Lapsed Account needs reconnecting',
    );
    expect(reviewRow).toHaveTextContent('1 post is ready to review');
  });

  it('groups the failed runs of one workflow and folds them inside its row', () => {
    const run = (id: string, day: string, label: string) => ({
      id,
      status: WorkflowExecutionStatus.FAILED,
      createdAt: `2026-12-${day}T12:00:00Z`,
      workflow: { label },
      workflowId: label,
    });
    mocks.executions = [
      run('swap_3', '24', 'Creator swap'),
      run('digest_1', '23', 'Daily digest'),
      {
        ...run('swap_2', '20', 'Creator swap'),
        failureReason: AgentFailureReason.DATA_SAVE_FAILED,
      },
      run('swap_1', '18', 'Creator swap'),
    ] as IWorkflowExecution[];

    render(<OperationalHomeContent />);

    const queue = within(screen.getByTestId('operational-home-needs-you'));
    const rows = queue.getAllByTestId('operational-home-needs-you-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Creator swap failed 3 times');
    expect(rows[1]).toHaveTextContent('Daily digest failed');
    expect(
      queue.getByTestId('operational-home-needs-you-count'),
    ).toHaveTextContent('2');

    const swap = within(rows[0]);
    expect(swap.getByRole('link', { name: 'Open last run' })).toHaveAttribute(
      'href',
      '/acme/moonrise/automation/runs/swap_3',
    );
    expect(swap.queryByRole('list')).toBeNull();
    expect(
      within(rows[1]).queryByRole('button', { name: 'Show runs' }),
    ).toBeNull();

    fireEvent.click(swap.getByRole('button', { name: 'Show runs' }));
    expect(
      swap
        .getAllByRole('link', { name: 'Open' })
        .map((link) => link.getAttribute('href')),
    ).toEqual([
      '/acme/moonrise/automation/runs/swap_3',
      '/acme/moonrise/automation/runs/swap_2',
      '/acme/moonrise/automation/runs/swap_1',
    ]);
    // Only a run that failed for another reason repeats its reason.
    expect(swap.getAllByText(/Check the workflow inputs/)).toHaveLength(1);
    expect(swap.getByText(/The result could not be saved/)).toBeVisible();

    fireEvent.click(swap.getByRole('button', { name: 'Hide runs' }));
    expect(swap.queryByRole('list')).toBeNull();
  });

  it('caps the attention queue at five rows and expands to the rest', () => {
    mocks.executions = Array.from({ length: 7 }, (_, index) => ({
      id: `exec_${index}`,
      status: WorkflowExecutionStatus.FAILED,
      createdAt: '2026-12-24T12:00:00Z',
      workflow: { label: `Workflow ${index}` },
      workflowId: `workflow_${index}`,
    })) as IWorkflowExecution[];

    render(<OperationalHomeContent />);

    const queue = within(screen.getByTestId('operational-home-needs-you'));
    const rowCount = () =>
      queue.getAllByTestId('operational-home-needs-you-row').length;
    expect(rowCount()).toBe(5);
    fireEvent.click(queue.getByRole('button', { name: 'Show 2 more' }));
    expect(rowCount()).toBe(7);
    fireEvent.click(queue.getByRole('button', { name: 'Show less' }));
    expect(rowCount()).toBe(5);
  });

  it('opens a single waiting post directly, without a one-click approval', () => {
    mocks.reviewInboxRecentItems = [buildReviewItem('item_1')];
    render(<OperationalHomeContent />);
    const queue = within(screen.getByTestId('operational-home-needs-you'));
    expect(queue.getByText('Review item_1')).toBeVisible();
    expect(queue.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(queue.getByRole('link', { name: 'Review' })).toHaveAttribute(
      'href',
      '/acme/moonrise/publishing/approvals/turbo_run_1/item_1',
    );
    expect(
      queue.getByRole('link', { name: 'Attention queue' }),
    ).toHaveAttribute('href', '/acme/moonrise/publishing/approvals');
  });

  it('hides abandoned OAuth attempts and sends reconnects to integrations', () => {
    mocks.brandState.credentials = [
      {
        id: 'cred_abandoned',
        brandId: 'brand_1',
        platform: CredentialPlatform.FACEBOOK,
        isConnected: false,
      } as ICredential,
      {
        id: 'cred_lapsed',
        brandId: 'brand_1',
        platform: CredentialPlatform.TWITTER,
        externalName: 'Lapsed Account',
        externalId: 'profile_2',
        isConnected: false,
      } as ICredential,
    ];
    render(<OperationalHomeContent />);

    expect(screen.getByTestId('performance')).toHaveTextContent(
      /^Lapsed Account$/,
    );

    const queue = within(screen.getByTestId('operational-home-needs-you'));
    expect(queue.getAllByTestId('operational-home-needs-you-row')).toHaveLength(
      1,
    );
    expect(queue.getByRole('link', { name: 'Reconnect' })).toHaveAttribute(
      'href',
      '/acme/moonrise/workspace/overview?settings=brand%2Faccounts',
    );
  });

  it('shows only unresolved past runs with their original dates and safe guidance', () => {
    mocks.executions = [
      {
        id: 'exec_1',
        status: WorkflowExecutionStatus.FAILED,
        createdAt: '2026-09-24T12:01:00Z',
        completedAt: '2026-09-24T12:03:00Z',
        updatedAt: '2026-12-18T12:03:00Z',
        error: 'Prisma invocation failed https://example.com/secret',
        workflow: { label: 'Daily trends digest' },
      },
      {
        id: 'handled',
        status: WorkflowExecutionStatus.FAILED,
        failureResolvedAt: '2026-12-17T00:00:00Z',
        workflow: { label: 'Handled run' },
      },
    ] as IWorkflowExecution[];
    render(<OperationalHomeContent />);

    const queue = within(screen.getByTestId('operational-home-needs-you'));
    expect(queue.queryByText(/Prisma|https:|secret/)).toBeNull();
    expect(queue.getByText(/Check the workflow inputs/)).toBeInTheDocument();
    expect(queue.queryByText('Handled run')).toBeNull();
    expect(
      queue.getByTestId('operational-home-needs-you-count'),
    ).toHaveTextContent('1');
    expect(
      screen.getByTestId('operational-home-needs-you').querySelector('time'),
    ).toHaveAttribute('datetime', '2026-09-24T12:03:00.000Z');
    expect(queue.queryByRole('button', { name: 'More actions' })).toBeNull();
    expect(queue.getByRole('link', { name: 'Open run' })).toHaveAttribute(
      'href',
      '/acme/moonrise/automation/runs/exec_1',
    );
  });

  it('resolves every run of a workflow and keeps the ones that fail', async () => {
    const user = userEvent.setup();
    mocks.superAdmin = true;
    mocks.executions = ['run_2', 'run_1'].map((id) => ({
      id,
      status: WorkflowExecutionStatus.FAILED,
      createdAt: '2026-12-10T12:00:00Z',
      workflow: { label: 'Old run' },
      workflowId: 'workflow_1',
    })) as IWorkflowExecution[];
    mocks.resolveFailure
      .mockRejectedValueOnce(new Error('Forbidden'))
      .mockRejectedValueOnce(new Error('Forbidden'))
      .mockResolvedValue({ failureResolvedAt: '2026-12-18T12:00:00Z' });
    render(<OperationalHomeContent />);
    const queue = within(screen.getByTestId('operational-home-needs-you'));
    const resolveAll = async () => {
      await user.click(queue.getByRole('button', { name: 'More actions' }));
      await user.click(
        await screen.findByRole('menuitem', { name: 'Mark all resolved' }),
      );
    };

    await resolveAll();
    await waitFor(() =>
      expect(mocks.notificationsError).toHaveBeenCalledWith(
        'Could not mark every run as resolved.',
      ),
    );
    expect(queue.getByText('Old run failed 2 times')).toBeInTheDocument();
    expect(mocks.executionsRefresh).not.toHaveBeenCalled();

    await resolveAll();
    await waitFor(() => expect(mocks.executionsRefresh).toHaveBeenCalled());
    expect(mocks.resolveFailure.mock.calls.slice(2)).toEqual([
      ['run_2', true],
      ['run_1', true],
    ]);
  });

  it('links to all pending reviews even when the sample is empty', () => {
    mocks.reviewInboxReadyCount = 8;
    render(<OperationalHomeContent />);
    const queue = within(screen.getByTestId('operational-home-needs-you'));
    expect(queue.getByRole('link', { name: 'Review' })).toHaveAttribute(
      'href',
      '/acme/moonrise/publishing/approvals',
    );
    expect(queue.queryByText('Nothing is waiting for review.')).toBeNull();
  });

  it('excludes credentials belonging to another brand from both account and attention surfaces', () => {
    mocks.brandState.credentials = [
      {
        id: 'foreign-credential',
        brandId: 'other-brand',
        isConnected: false,
        externalName: 'Private other brand account',
        externalId: 'external',
        platform: CredentialPlatform.TWITTER,
      } as ICredential,
    ];
    render(<OperationalHomeContent />);
    expect(
      screen.queryByText('Private other brand account'),
    ).not.toBeInTheDocument();
  });
});
