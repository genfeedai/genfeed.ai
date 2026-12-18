// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import {
  ActivityKey,
  CredentialPlatform,
  PageScope,
  ReleaseStatus,
  TargetExecutionState,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import type {
  IActivity,
  ICredential,
  IReleaseGroup,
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
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type ReviewInboxItem =
  OverviewBootstrapPayload['reviewInbox']['recentItems'][number];

const mocks = vi.hoisted(() => ({
  pathname: '/acme/moonrise/workspace/overview',
  activities: [] as IActivity[],
  activityIsError: false,
  activityOptions: undefined as { scope?: string } | undefined,
  collectionBrandId: 'brand_1' as string | undefined,
  accessState: { organizationId: 'org_1' } as {
    organizationId?: string;
  } | null,
  activityRefresh: vi.fn(async () => undefined),
  turboRunItemAction: vi.fn(async () => ({})),
  cancelExecution: vi.fn(async () => undefined),
  superAdmin: false,
  resolveFailure: vi.fn(),
  executions: [] as IWorkflowExecution[],
  reviewInboxReadyCount: 0,
  publications: [] as IReleaseGroup[],
  publicationsIsError: false,
  publicationsIsLoading: false,
  publicationsRefresh: vi.fn(async () => undefined),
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
  // `null` keeps the upcoming-schedule fetch pending so synchronous tests see
  // a stable loading panel with no post-test state updates.
  upcomingReleases: null as unknown[] | null,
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

vi.mock('@services/content/release-groups.service', () => ({
  ReleaseGroupsService: {
    getInstance: () => ({
      findAllPages: () =>
        mocks.upcomingReleases === null
          ? new Promise(() => {})
          : Promise.resolve(mocks.upcomingReleases),
    }),
  },
}));

vi.mock('@/hooks/auth/use-is-super-admin/use-is-super-admin', () => ({
  useIsSuperAdmin: () => mocks.superAdmin,
}));

vi.mock('@services/automation/workflow-executions.service', () => ({
  WorkflowExecutionsService: {
    getInstance: () => ({ setAdminFailureResolved: mocks.resolveFailure }),
  },
}));

vi.mock('@services/turbo/turbo-runs.service', () => ({
  TurboRunsService: {
    getInstance: () => ({ itemAction: mocks.turboRunItemAction }),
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

vi.mock('@/hooks/data/activities/use-activities/use-activities', () => ({
  useActivities: (options: { scope?: string }) => {
    mocks.activityOptions = options;
    return {
      activities: mocks.activities,
      activityStats: { statusCounts: {}, todayCount: 0, total: 0 },
      clearCompletedActivities: vi.fn(),
      error: null,
      filter: '',
      filteredActivities: mocks.activities,
      isError: mocks.activityIsError,
      isLoading: false,
      isRefreshing: false,
      markActivitiesAsRead: vi.fn(),
      refresh: mocks.activityRefresh,
      setFilter: vi.fn(),
      toggleActivityRead: vi.fn(),
    };
  },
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

vi.mock('./use-home-publications', () => ({
  useHomePublications: () => ({
    isError: mocks.publicationsIsError,
    isLoading: mocks.publicationsIsLoading,
    publications: mocks.publications,
    refresh: mocks.publicationsRefresh,
  }),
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
    mocks.activities = [];
    mocks.accessState = { organizationId: 'org_1' };
    mocks.activityIsError = false;
    mocks.activityOptions = undefined;
    mocks.collectionBrandId = 'brand_1';
    mocks.publications = [];
    mocks.publicationsIsError = false;
    mocks.publicationsIsLoading = false;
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
    mocks.upcomingReleases = null;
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

  it('renders all operational control-plane sections when configured', async () => {
    mocks.upcomingReleases = [];

    render(<OperationalHomeContent />);

    expect(
      screen.getByTestId('operational-home-needs-you'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('operational-home-publishing'),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('operational-home-upcoming'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('operational-home-credentials'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('operational-home-activity')).toBeInTheDocument();
    expect(screen.queryByText(/Studio/i)).not.toBeInTheDocument();

    const emptyStates = screen.getAllByTestId('workspace-empty-state');
    expect(emptyStates).toHaveLength(3);
    for (const emptyState of emptyStates) {
      expect(within(emptyState).queryByRole('link')).not.toBeInTheDocument();
    }
  });

  it('resolves overview activity descriptions through the message catalog', () => {
    mocks.activities = [
      {
        createdAt: '2026-08-08T12:00:00.000Z',
        id: 'activity-1',
        isDeleted: false,
        isRead: false,
        key: ActivityKey.IMAGE_PROCESSING,
        source: 'image-generate',
        updatedAt: '2026-08-08T12:00:00.000Z',
        value: 'image-1',
      } as IActivity,
    ];

    render(<OperationalHomeContent />);

    expect(screen.getByText('Generating an image…')).toBeInTheDocument();
    expect(mocks.translate).toHaveBeenCalledWith(
      'activity.lifecycle.processing',
      expect.objectContaining({
        articleSubject: 'an image',
        operation: 'generate',
        subject: 'image',
      }),
    );
  });

  it('reads only the selected brand activity on a brand page', () => {
    render(<OperationalHomeContent />);

    expect(mocks.activityOptions?.scope).toBe(PageScope.BRAND);
  });

  it('reads the organization activity feed on the org-level home', () => {
    mocks.collectionBrandId = undefined;

    render(<OperationalHomeContent />);

    expect(mocks.activityOptions?.scope).toBe(PageScope.ORGANIZATION);
  });

  it('uses organization-level brand setup actions when no brand is available', () => {
    mocks.pathname = '/acme/~/workspace/overview';
    mocks.executionsIsLoading = true;
    mocks.brandState.brands = [
      {
        organization: { slug: 'acme' },
        organizationId: 'org_1',
      },
    ];
    mocks.brandState.selectedBrand = mocks.brandState.brands[0] ?? null;

    render(<OperationalHomeContent />);

    expect(
      within(screen.getByTestId('operational-home-needs-you')).queryByRole(
        'status',
      ),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add a brand' })).toHaveAttribute(
      'href',
      '/acme/~/settings/brands',
    );

    for (const name of ['Attention queue', 'Publishing', 'Accounts']) {
      expect(screen.getByRole('link', { name })).toHaveAttribute(
        'href',
        '/acme/~/settings/brands',
      );
    }
  });

  it('wires the surface retry actions to their refresh handlers', () => {
    mocks.activityIsError = true;
    mocks.overviewIsError = true;
    mocks.brandState.credentialsError = new Error('credentials unavailable');

    render(<OperationalHomeContent />);

    for (const button of screen.getAllByRole('button', {
      name: 'Retry',
    })) {
      fireEvent.click(button);
    }

    expect(mocks.overviewRefresh).toHaveBeenCalledTimes(1);
    expect(mocks.activityRefresh).toHaveBeenCalledTimes(1);
    expect(mocks.brandRefresh).toHaveBeenCalledTimes(2);
  });

  it('isolates overview failure from credential and activity summaries', () => {
    mocks.overviewIsError = true;

    render(<OperationalHomeContent />);

    expect(
      screen.getByText(/Approval state is temporarily unavailable/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Publishing state could not be loaded/),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId('operational-home-credentials'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('operational-home-activity')).toBeInTheDocument();
  });

  it('does not present internal email jobs as publications', () => {
    mocks.executions = [
      {
        id: 'email-1',
        status: WorkflowExecutionStatus.COMPLETED,
        createdAt: '2026-09-24T12:00:00Z',
        workflow: { label: 'Organization System Emails' },
      },
      {
        id: 'email-2',
        status: WorkflowExecutionStatus.FAILED,
        createdAt: '2026-09-24T12:01:00Z',
        workflow: { label: 'Lifecycle Email Delivery' },
      },
    ] as IWorkflowExecution[];
    render(<OperationalHomeContent />);
    const publishing = screen.getByTestId('operational-home-publishing');
    expect(
      within(publishing).queryByText('Organization System Emails'),
    ).not.toBeInTheDocument();
    expect(
      within(publishing).queryByText('Lifecycle Email Delivery'),
    ).not.toBeInTheDocument();
  });

  it('offers a connection link in the empty Accounts panel', () => {
    render(<OperationalHomeContent />);
    const accounts = screen.getByTestId('operational-home-credentials');
    expect(
      within(accounts).getByRole('link', { name: 'Connect account' }),
    ).toHaveAttribute(
      'href',
      '/acme/moonrise/workspace/overview?connectors=socials',
    );
  });

  it('opens the post editor from a publishing row and leads it with the account avatar', () => {
    mocks.publications = [
      {
        id: 'release_1',
        status: ReleaseStatus.PUBLISHED,
        targets: [
          {
            credential: {
              externalHandle: 'acme_x',
              id: 'cred_x',
              brandId: 'brand_1',
              platform: 'twitter',
            },
            id: 'post_1',
            platform: 'twitter',
          },
        ],
        title: 'Launch announcement',
        updatedAt: '2026-09-24T12:00:00Z',
      },
    ] as unknown as IReleaseGroup[];
    render(<OperationalHomeContent />);
    const publishing = screen.getByTestId('operational-home-publishing');
    expect(
      within(publishing).getByRole('link', { name: /Launch announcement/ }),
    ).toHaveAttribute('href', '/acme/moonrise/publishing/posts/post_1');
    expect(within(publishing).getByTitle('@acme_x')).toBeInTheDocument();
  });

  it('opens publication details from a publishing row without targets', () => {
    mocks.publications = [
      {
        id: 'release_1',
        title: 'Launch announcement',
        status: ReleaseStatus.SCHEDULED,
        updatedAt: '2026-09-24T12:00:00Z',
      },
    ] as IReleaseGroup[];
    render(<OperationalHomeContent />);
    const publishing = screen.getByTestId('operational-home-publishing');
    expect(
      within(publishing).getByRole('link', { name: /Launch announcement/ }),
    ).toHaveAttribute(
      'href',
      '/acme/moonrise/publishing/posts?release=release_1',
    );
    expect(within(publishing).getByText('scheduled')).toBeInTheDocument();
  });

  it('paints the cached upcoming schedule at once when home is opened again', async () => {
    const tomorrowNoon = new Date();
    tomorrowNoon.setDate(tomorrowNoon.getDate() + 1);
    tomorrowNoon.setHours(12, 0, 0, 0);
    mocks.publications = [
      {
        id: 'release_1',
        title: 'Launch announcement',
        status: ReleaseStatus.SCHEDULED,
        updatedAt: '2026-09-24T12:00:00Z',
      },
    ] as IReleaseGroup[];
    mocks.upcomingReleases = [
      {
        id: 'release_1',
        targets: [
          {
            executionState: TargetExecutionState.SCHEDULED,
            id: 'target_1',
            scheduledAt: tomorrowNoon.toISOString(),
          },
        ],
      },
    ];
    const client = createTestQueryClient();
    const firstVisit = renderView(<OperationalHomeContent />, {
      wrapper: queryClientWrapper(client),
    });
    expect(
      await within(screen.getByTestId('operational-home-upcoming')).findByText(
        'today',
      ),
    ).toBeInTheDocument();
    firstVisit.unmount();

    mocks.upcomingReleases = null;
    renderView(<OperationalHomeContent />, {
      wrapper: queryClientWrapper(client),
    });

    const upcoming = screen.getByTestId('operational-home-upcoming');
    expect(within(upcoming).getByText('today')).toBeInTheDocument();
    expect(within(upcoming).getByText('scheduled')).toBeInTheDocument();
  });

  it('retries a publishing failure through its own query', () => {
    mocks.publicationsIsError = true;
    render(<OperationalHomeContent />);
    const publishing = screen.getByTestId('operational-home-publishing');
    expect(
      within(publishing).getByText(/Publishing state could not be loaded/),
    ).toBeInTheDocument();
    fireEvent.click(within(publishing).getByRole('button', { name: 'Retry' }));
    expect(mocks.publicationsRefresh).toHaveBeenCalledTimes(1);
    expect(mocks.overviewRefresh).not.toHaveBeenCalled();
  });

  it('keeps ready cards visible while publishing loads', () => {
    mocks.publicationsIsLoading = true;
    render(<OperationalHomeContent />);
    expect(
      within(screen.getByTestId('operational-home-publishing')).getAllByRole(
        'status',
      ),
    ).toHaveLength(1);
    expect(
      within(screen.getByTestId('operational-home-credentials')).queryByRole(
        'status',
      ),
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId('operational-home-activity')).queryByRole(
        'status',
      ),
    ).not.toBeInTheDocument();
  });

  it('isolates activity failure from the other operational summaries', () => {
    mocks.activityIsError = true;

    render(<OperationalHomeContent />);

    expect(
      screen.getByText(/Recent activity is temporarily unavailable/),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('operational-home-needs-you'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('operational-home-publishing'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('operational-home-credentials'),
    ).toBeInTheDocument();
  });

  it('distinguishes credential loading from an empty credential list', () => {
    mocks.brandState.credentialsLoading = true;

    render(<OperationalHomeContent />);

    const credentials = screen.getByTestId('operational-home-credentials');
    expect(within(credentials).getByRole('status')).toHaveAccessibleName(
      'Loading credential health…',
    );
    expect(
      within(credentials).getByTestId('skeleton-card'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('No accounts are connected yet.'),
    ).not.toBeInTheDocument();
  });

  it('surfaces credential errors with a working retry', () => {
    mocks.brandState.credentialsError = new Error('credentials unavailable');

    render(<OperationalHomeContent />);

    expect(
      screen.getByText(/Credential health is temporarily unavailable/),
    ).toBeInTheDocument();
    fireEvent.click(
      within(screen.getByTestId('operational-home-credentials')).getByRole(
        'button',
        { name: 'Retry' },
      ),
    );
    expect(mocks.brandRefresh).toHaveBeenCalledOnce();
    expect(
      screen.queryByText('No accounts are connected yet.'),
    ).not.toBeInTheDocument();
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
    expect(frame).not.toHaveClass('border-warning/50');
    expect(frame).not.toHaveClass('border-destructive/50');
    expect(
      within(needsYou).queryByTestId('operational-home-needs-you-count'),
    ).not.toBeInTheDocument();
    expect(
      within(needsYou).queryByTestId('operational-home-needs-you-alert'),
    ).not.toBeInTheDocument();
  });

  it('flags a queue with waiting reviews in amber with the full count', () => {
    mocks.reviewInboxRecentItems = Array.from({ length: 7 }, (_, index) =>
      buildReviewItem(`item_${index + 1}`),
    );

    render(<OperationalHomeContent />);

    const needsYou = screen.getByTestId('operational-home-needs-you');
    expect(
      needsYou.querySelector('[data-slot="workspace-surface-body"]'),
    ).toHaveClass('border-warning/50');
    // The count covers every waiting item, not only the five rows shown.
    const count = within(needsYou).getByTestId(
      'operational-home-needs-you-count',
    );
    expect(count).toHaveTextContent('7');
    expect(count).toHaveAttribute('aria-hidden', 'true');
    expect(needsYou).toHaveTextContent('7 items need attention');
    expect(
      within(needsYou).getByTestId('operational-home-needs-you-alert'),
    ).toHaveClass('text-warning');
    // The review status sits on the right, beside the approve action.
    const [firstRow] = within(needsYou).getAllByTestId(
      'operational-home-needs-you-row',
    );
    const approve = within(firstRow).getByRole('button', { name: 'Approve' });
    expect(approve.parentElement).toHaveTextContent('Ready to review');
  });

  it('marks failed runs and lost accounts as blocking in red', () => {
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
      within(needsYou).getByTestId('operational-home-needs-you-alert'),
    ).toHaveClass('text-destructive');
    expect(
      needsYou.querySelector('[data-slot="workspace-surface-body"]'),
    ).toHaveClass('border-destructive/50');
    // Blockers lead, each with its status beside its action.
    const [failedRow, credentialRow, reviewRow] = within(
      needsYou,
    ).getAllByTestId('operational-home-needs-you-row');
    expect(failedRow).toHaveTextContent('Daily trends digest');
    expect(failedRow).toHaveTextContent(/failed/i);
    expect(credentialRow).toHaveTextContent('Lapsed Account');
    expect(reviewRow).toHaveTextContent('Ready to review');
  });

  it('keeps blockers visible past the row cap and counts every ready review', () => {
    mocks.reviewInboxRecentItems = Array.from({ length: 6 }, (_, index) =>
      buildReviewItem(`item_${index + 1}`),
    );
    mocks.reviewInboxReadyCount = 12;
    mocks.executions = [
      {
        id: 'exec_1',
        status: WorkflowExecutionStatus.FAILED,
        createdAt: '2026-09-24T12:01:00Z',
        error: 'Provider rejected the prompt',
        workflow: { label: 'Daily trends digest' },
      },
    ] as IWorkflowExecution[];

    render(<OperationalHomeContent />);

    const needsYou = screen.getByTestId('operational-home-needs-you');
    const rows = within(needsYou).getAllByTestId(
      'operational-home-needs-you-row',
    );
    expect(rows).toHaveLength(5);
    expect(rows[0]).toHaveTextContent('Daily trends digest');
    expect(
      within(needsYou).getByTestId('operational-home-needs-you-count'),
    ).toHaveTextContent('13');
    expect(needsYou).toHaveTextContent('13 items need attention');
    const queue = within(needsYou);
    fireEvent.click(queue.getByRole('button', { name: 'Show 2 more' }));
    expect(queue.getAllByRole('button', { name: 'Approve' })).toHaveLength(6);
    expect(
      queue.getByRole('link', { name: 'View all reviews' }),
    ).toHaveAttribute('href', '/acme/moonrise/publishing/approvals');
    fireEvent.click(queue.getByRole('button', { name: 'Show less' }));
    expect(queue.getAllByTestId('operational-home-needs-you-row')).toHaveLength(
      5,
    );
  });

  it('caps the attention queue at five rows and links to the rest', () => {
    mocks.reviewInboxRecentItems = Array.from({ length: 9 }, (_, index) =>
      buildReviewItem(`item_${index + 1}`),
    );

    render(<OperationalHomeContent />);

    const needsYou = screen.getByTestId('operational-home-needs-you');
    expect(
      within(needsYou).getAllByTestId('operational-home-needs-you-row'),
    ).toHaveLength(5);
    expect(
      within(needsYou).getByRole('link', {
        name: 'Attention queue',
      }),
    ).toHaveAttribute('href', '/acme/moonrise/publishing/approvals');
    expect(needsYou).not.toHaveTextContent('{count} more waiting');
    expect(
      within(needsYou).queryByRole('link', {
        name: 'Open queue',
      }),
    ).not.toBeInTheDocument();
  });

  it('opens a post from its title and uses a compact approve control', () => {
    mocks.reviewInboxRecentItems = [buildReviewItem('item_1')];
    render(<OperationalHomeContent />);
    const queue = within(screen.getByTestId('operational-home-needs-you'));
    expect(
      queue.getByRole('link', { name: 'Open Review item_1' }),
    ).toHaveAttribute(
      'href',
      '/acme/moonrise/publishing/approvals/turbo_run_1/item_1',
    );
    expect(queue.getByRole('button', { name: 'Approve' })).toHaveClass(
      'size-8',
    );
    expect(queue.queryByText('Open')).not.toBeInTheDocument();
  });

  it('uses the shared account identity with a handle and one platform badge', () => {
    mocks.brandState.credentials = [
      {
        id: 'cred_1',
        brandId: 'brand_1',
        platform: CredentialPlatform.TWITTER,
        externalName: 'Vincent',
        externalHandle: '@VincentShipsIt',
        externalAvatar: 'https://cdn.example.com/profile.jpg',
        externalId: 'profile_1',
        isConnected: true,
      } as ICredential,
    ];
    render(<OperationalHomeContent />);
    const accounts = within(screen.getByTestId('operational-home-credentials'));
    expect(accounts.getByText('Vincent')).toBeInTheDocument();
    expect(accounts.getByText('@VincentShipsIt')).toBeInTheDocument();
    expect(accounts.queryByText('twitter')).not.toBeInTheDocument();
    expect(accounts.getByText('X')).toHaveClass('sr-only');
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

    const accounts = within(screen.getByTestId('operational-home-credentials'));
    expect(accounts.queryByText('Lapsed Account')).not.toBeInTheDocument();
    expect(
      accounts.getByText(
        'Account problems are listed in the attention queue above.',
      ),
    ).toBeInTheDocument();
    expect(accounts.queryByText('Facebook')).not.toBeInTheDocument();

    const queue = within(screen.getByTestId('operational-home-needs-you'));
    expect(queue.getAllByTestId('operational-home-needs-you-row')).toHaveLength(
      1,
    );
    expect(queue.getByRole('link', { name: 'Reconnect' })).toHaveAttribute(
      'href',
      '/acme/moonrise/workspace/overview?connectors=socials',
    );

    // The status badge sits in the same cluster as the action it explains.
    const reconnect = queue.getByRole('link', { name: 'Reconnect' });
    expect(reconnect.parentElement).toContainElement(
      queue.getByText('Disconnected'),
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
      queue.getByText('Past run').parentElement?.querySelector('time'),
    ).toHaveAttribute('datetime', '2026-09-24T12:03:00.000Z');
    expect(queue.queryByRole('button', { name: 'Mark resolved' })).toBeNull();
    expect(queue.getByRole('link', { name: 'Open' })).toHaveAttribute(
      'href',
      '/acme/moonrise/automation/runs/exec_1',
    );
  });

  it('keeps a failed resolution visible and refreshes only after an explicit successful resolution', async () => {
    mocks.superAdmin = true;
    mocks.executions = [
      {
        id: 'run_1',
        status: WorkflowExecutionStatus.FAILED,
        createdAt: '2026-12-10T12:00:00Z',
        updatedAt: '2026-12-18T12:00:00Z',
        workflow: { label: 'Old run' },
      },
    ] as IWorkflowExecution[];
    mocks.resolveFailure
      .mockRejectedValueOnce(new Error('Forbidden'))
      .mockResolvedValueOnce({ failureResolvedAt: '2026-12-18T12:00:00Z' });
    render(<OperationalHomeContent />);
    const queue = within(screen.getByTestId('operational-home-needs-you'));
    expect(
      queue.getByText('Past run').parentElement?.querySelector('time'),
    ).toHaveAttribute('datetime', '2026-12-10T12:00:00.000Z');
    expect(mocks.resolveFailure).not.toHaveBeenCalled();
    const resolve = queue.getByRole('button', { name: 'Mark resolved' });
    fireEvent.click(resolve);
    await waitFor(() =>
      expect(mocks.notificationsError).toHaveBeenCalledWith(
        'Could not mark this run as resolved.',
      ),
    );
    expect(queue.getByText('Old run')).toBeInTheDocument();
    expect(mocks.executionsRefresh).not.toHaveBeenCalled();
    fireEvent.click(resolve);
    await waitFor(() => expect(mocks.executionsRefresh).toHaveBeenCalled());
    expect(mocks.resolveFailure).toHaveBeenCalledWith('run_1', true);
  });

  it('links to all pending reviews even when the sample is empty', () => {
    mocks.reviewInboxReadyCount = 8;
    render(<OperationalHomeContent />);
    const queue = within(screen.getByTestId('operational-home-needs-you'));
    expect(
      queue.getByRole('link', { name: 'View all reviews' }),
    ).toHaveAttribute('href', '/acme/moonrise/publishing/approvals');
    expect(queue.queryByText('Nothing is waiting for review.')).toBeNull();
  });

  it('renders review video media with a paused video thumbnail', () => {
    mocks.reviewInboxRecentItems = [
      {
        ...buildReviewItem('item_video'),
        format: 'video',
        mediaUrl: 'https://cdn.example.com/review.mp4',
      },
    ];
    render(<OperationalHomeContent />);
    const row = screen.getByTestId('operational-home-needs-you-row');
    const video = row.querySelector('video');
    expect(video).toHaveAttribute(
      'src',
      'https://cdn.example.com/review.mp4#t=0.001',
    );
    expect(video).toHaveAttribute('preload', 'metadata');
    expect(video).not.toHaveAttribute('autoplay');
    expect(row.querySelector('img')).toBeNull();
  });

  it('approves a review item and refreshes the overview on success', async () => {
    mocks.reviewInboxRecentItems = [
      {
        turboRunId: 'turbo_run_1',
        createdAt: '2026-08-08T12:00:00.000Z',
        format: 'image',
        id: 'item_1',
        platform: 'instagram',
        postId: 'post_1',
        reviewDecision: 'unset',
        status: 'ready',
        summary: 'Product hero shot',
      },
    ];

    render(<OperationalHomeContent />);

    fireEvent.click(
      within(screen.getByTestId('operational-home-needs-you')).getByRole(
        'button',
        { name: 'Approve' },
      ),
    );

    await waitFor(() =>
      expect(mocks.turboRunItemAction).toHaveBeenCalledWith('turbo_run_1', {
        action: 'approve',
        itemIds: ['item_1'],
      }),
    );
    expect(mocks.overviewRefresh).toHaveBeenCalled();
    expect(mocks.notificationsError).not.toHaveBeenCalled();
  });

  it('surfaces a notification when approving a review item fails', async () => {
    mocks.reviewInboxRecentItems = [
      {
        turboRunId: 'turbo_run_1',
        createdAt: '2026-08-08T12:00:00.000Z',
        format: 'image',
        id: 'item_1',
        platform: 'instagram',
        postId: 'post_1',
        reviewDecision: 'unset',
        status: 'ready',
        summary: 'Product hero shot',
      },
    ];
    mocks.turboRunItemAction.mockRejectedValueOnce(new Error('approve failed'));

    render(<OperationalHomeContent />);

    fireEvent.click(
      within(screen.getByTestId('operational-home-needs-you')).getByRole(
        'button',
        { name: 'Approve' },
      ),
    );

    await waitFor(() =>
      expect(mocks.notificationsError).toHaveBeenCalledWith(
        'Failed to approve the item',
      ),
    );
    expect(mocks.loggerError).toHaveBeenCalledWith(
      'Approve review item failed',
      expect.any(Error),
    );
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
