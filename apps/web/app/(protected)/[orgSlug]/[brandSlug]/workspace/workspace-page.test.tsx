import '@testing-library/jest-dom/vitest';
import { queryClientWrapper } from '@app-tests/query-client.harness';
import {
  act,
  fireEvent,
  render as renderWithoutQueryClient,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceTaskDetailProps } from '@/props/workspace/workspace-task-inspector.props';
import WorkspacePageContent from './workspace-page';

function render(ui: ReactElement) {
  return renderWithoutQueryClient(ui, { wrapper: queryClientWrapper() });
}

const inboxReadMock = vi.hoisted(() => ({ mutate: vi.fn() }));

vi.mock('@/hooks/data/tasks/use-workspace-inbox-read', async () => {
  const { isUnreadWorkspaceInboxTask } = await import(
    '@services/management/tasks.service'
  );
  return {
    useWorkspaceInboxRead: () => ({
      state: {
        data: { reads: [], unreadCount: 4 },
        isLoading: false,
        isError: false,
      },
      read: { isPending: false, isError: false, mutate: inboxReadMock.mutate },
      isUnread: isUnreadWorkspaceInboxTask,
    }),
  };
});

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

// The rail is rendered by the shell, not the page — the page only mounts the
// adapter that registers it. Render the real detail view inline here so
// assertions against its content and footer actions keep working, and expose
// a "Close" button standing in for the shell's own close affordance so the
// `onClose` wiring (the old Sheet's `onOpenChange(false)` branch) stays
// covered.
vi.mock('./workspace-task-rail-adapter', async () => {
  const { WorkspaceTaskDetail } = await import('./workspace-task-inspector');

  function WorkspaceTaskRailAdapter({
    onClose,
    ...detailProps
  }: WorkspaceTaskDetailProps & { onClose: () => void }) {
    if (!detailProps.task) {
      return null;
    }

    return (
      <div>
        <WorkspaceTaskDetail {...detailProps} />
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    );
  }

  return { WorkspaceTaskRailAdapter };
});

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
  dismiss: vi.fn(),
  ensurePlanningThread: vi.fn(),
  findByIds: vi.fn(),
  findOne: vi.fn(),
  getExecutionById: vi.fn(),
  getToken: vi.fn(),
  keepOutput: vi.fn(),
  list: vi.fn(),
  loggerWarn: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  requestChanges: vi.fn(),
  resolveAuthToken: vi.fn(),
  searchParamsString: '',
  sentryAddBreadcrumb: vi.fn(),
  studioEnabled: true,
  subscribe: vi.fn(),
  trashOutput: vi.fn(),
  unkeepOutput: vi.fn(),
  workflowExecutions: [] as {
    creditsUsed: number;
    id: string;
    status: string;
  }[],
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    getToken: mocks.getToken,
    isLoaded: true,
    isSignedIn: true,
    orgId: 'org-1',
    sessionId: 'session-1',
    userId: 'user-1',
  }),
}));

vi.mock('@genfeedai/auth-client/react', () => ({
  useAuth: () => ({
    getToken: mocks.getToken,
    isLoaded: true,
    isSignedIn: true,
    orgId: 'org-1',
    userId: 'user-1',
  }),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brands: [
      {
        id: 'brand-1',
        slug: 'acme-creator',
        organization: { id: 'org-1', slug: 'acme-org' },
      },
    ],
    organizationId: 'org-1',
  }),
  useBrandId: () => 'brand-1',
}));

vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: mocks.resolveAuthToken,
  resolveRequiredAuthToken: (...args: unknown[]) =>
    mocks.resolveAuthToken(...args),
}));

vi.mock('@/hooks/feature-flags/use-feature-flag', () => ({
  useFeatureFlag: () => mocks.studioEnabled,
}));

vi.mock('@/features/trends/hooks/use-trends/use-trends', () => ({
  useTrends: () => ({
    error: null,
    isLoading: false,
    isRefreshing: false,
    refresh: vi.fn(),
    refreshTrends: vi.fn(),
    selectedPlatform: 'all',
    setSelectedPlatform: vi.fn(),
    summary: {
      connectedPlatforms: [],
      lockedPlatforms: [],
      totalTrends: 0,
    },
    trends: [],
  }),
}));

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({
    subscribe: mocks.subscribe,
  }),
}));

vi.mock('@services/automation/workflow-executions.service', () => ({
  WorkflowExecutionsService: {
    getInstance: () => ({
      getById: mocks.getExecutionById,
    }),
  },
}));

vi.mock('@/hooks/data/workflow-executions/use-workflow-executions', () => ({
  useWorkflowExecutions: () => {
    const executions = mocks.workflowExecutions;
    return {
      cancelExecution: vi.fn(),
      executions,
      isLoading: false,
      refresh: vi.fn(),
      stats: {
        active: executions.filter(
          (execution) =>
            execution.status === 'PENDING' || execution.status === 'RUNNING',
        ).length,
        completed: executions.filter(
          (execution) => execution.status === 'COMPLETED',
        ).length,
        failed: executions.filter((execution) => execution.status === 'FAILED')
          .length,
        total: executions.length,
        completedToday: 0,
        failedToday: 0,
        totalCredits: executions.reduce(
          (total, execution) => total + execution.creditsUsed,
          0,
        ),
      },
    };
  },
}));

vi.mock('@services/content/ingredients.service', () => ({
  IngredientsService: {
    getInstance: () => ({
      findByIds: mocks.findByIds,
    }),
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: {
    warn: mocks.loggerWarn,
  },
}));

vi.mock('@sentry/nextjs', () => ({
  addBreadcrumb: mocks.sentryAddBreadcrumb,
}));

vi.mock('@services/management/tasks.service', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@services/management/tasks.service')>();

  return {
    ...actual,
    TasksService: {
      getInstance: () => ({
        approve: mocks.approve,
        dismiss: mocks.dismiss,
        ensurePlanningThread: mocks.ensurePlanningThread,
        findOne: mocks.findOne,
        keepOutput: mocks.keepOutput,
        list: mocks.list,
        requestChanges: mocks.requestChanges,
        trashOutput: mocks.trashOutput,
        unkeepOutput: mocks.unkeepOutput,
      }),
    },
  };
});

vi.mock('next/navigation', () => ({
  useParams: () => ({ brandSlug: 'acme-creator', orgSlug: 'acme-org' }),
  usePathname: () => '/workspace/inbox',
  useRouter: () => ({
    push: mocks.push,
    replace: mocks.replace,
  }),
  useSearchParams: () => {
    const searchParams = new URLSearchParams(mocks.searchParamsString);

    return {
      get: (key: string) => searchParams.get(key),
      toString: () => mocks.searchParamsString,
    };
  },
}));

function makeTask(overrides: Record<string, unknown> = {}) {
  return {
    brandId: 'brand-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    dismissedAt: null,
    eventStream: [],
    executionPathUsed: 'image_generation',
    id: 'task-1',
    identifier: 'TASK-1',
    isDeleted: false,
    linkedApprovalIds: [],
    linkedEntities: [],
    linkedOutputIds: [],
    linkedExecutionIds: [],
    organizationId: 'org-1',
    outputType: 'image',
    priority: 'high',
    progress: {
      activeRunCount: 1,
      message: 'Generating assets',
      percent: 60,
      stage: 'render',
    },
    request: 'Create a campaign image',
    reviewState: 'pending_approval',
    routingSummary: 'Image generation route',
    status: 'in_review',
    taskNumber: 1,
    title: 'Campaign image',
    updatedAt: '2026-01-01T01:00:00.000Z',
    ...overrides,
  };
}

function makeInspectorTask(overrides: Record<string, unknown> = {}) {
  return makeTask({
    approvedOutputIds: ['output-1'],
    decomposition: {
      continuityQa: {
        clips: [
          {
            character: {
              confidence: 0.91,
              summary: 'Face shape changed.',
              verdict: 'drift',
            },
            clipId: 'task-clip-1',
            clipIndex: 0,
            errors: [],
            evidenceFrames: [
              {
                kind: 'contact_sheet',
                url: 'https://cdn.example.com/task-clip-sheet.png',
              },
            ],
            outfit: {
              confidence: 0.82,
              summary: 'Wardrobe changed.',
              verdict: 'drift',
            },
            product: {
              confidence: null,
              summary: 'Not visible.',
              verdict: 'not_assessed',
            },
          },
        ],
        completedAt: '2026-01-01T00:59:00.000Z',
        modelKey: 'openai/gpt-4.1-mini',
        projectId: 'clipper-project-task',
        referenceAssetIds: { character: ['face-1'], product: [] },
        runId: 'clipper-run-task',
        schemaVersion: 1,
        status: 'completed',
        summary: {
          assessedClipCount: 1,
          driftClipCount: 1,
          errorClipCount: 0,
          totalClipCount: 1,
        },
      },
    },
    eventStream: [
      {
        id: 'event-1',
        payload: { message: 'Ready for review' },
        timestamp: '2026-01-01T01:00:00.000Z',
        type: 'task_ready_for_review',
      },
    ],
    linkedIssueId: 'issue-1',
    linkedOutputIds: ['output-1', 'output-2'],
    linkedExecutionIds: ['execution-1'],
    resultPreview: 'Generated image preview',
    ...overrides,
  });
}

// Radix tabs activate on pointer down (and focus), not on click.
function selectTab(tab: HTMLElement): void {
  fireEvent.mouseDown(tab, { button: 0 });
  fireEvent.focus(tab);
  fireEvent.click(tab);
}

// Every app is on offer, so no entry point is hidden.
vi.mock('@/components/shell/use-available-rail-apps', () => ({
  useHasAppsBeyondDashboard: () => true,
  useIsAppAvailable: () => true,
  useIsHrefAvailable: () => () => true,
}));

describe('WorkspacePageContent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.searchParamsString = '';
    mocks.replace.mockImplementation((nextHref: string) => {
      mocks.searchParamsString = nextHref.split('?')[1] ?? '';
    });
    mocks.studioEnabled = true;
    mocks.resolveAuthToken.mockResolvedValue('token-1');
    mocks.subscribe.mockReturnValue(vi.fn());
    mocks.workflowExecutions = [];
    mocks.list.mockResolvedValue([
      makeInspectorTask(),
      makeTask({
        id: 'task-2',
        identifier: 'TASK-2',
        reviewState: 'none',
        status: 'done',
        title: 'Completed caption',
      }),
    ]);
    mocks.approve.mockImplementation((taskId: string) =>
      Promise.resolve(
        makeTask({ id: taskId, reviewState: 'approved', status: 'done' }),
      ),
    );
    mocks.requestChanges.mockImplementation((taskId: string) =>
      Promise.resolve(
        makeTask({
          id: taskId,
          requestedChangesReason:
            'Please revise this task from the workspace inbox.',
          reviewState: 'changes_requested',
          status: 'in_review',
        }),
      ),
    );
    mocks.dismiss.mockImplementation((taskId: string) =>
      Promise.resolve(
        makeTask({
          dismissedAt: '2026-01-01T02:00:00.000Z',
          id: taskId,
          reviewState: 'dismissed',
        }),
      ),
    );
    mocks.keepOutput.mockImplementation((taskId: string) =>
      Promise.resolve(
        makeInspectorTask({
          approvedOutputIds: ['output-1', 'output-2'],
          id: taskId,
        }),
      ),
    );
    mocks.unkeepOutput.mockImplementation((taskId: string) =>
      Promise.resolve(makeInspectorTask({ approvedOutputIds: [], id: taskId })),
    );
    mocks.trashOutput.mockImplementation((taskId: string) =>
      Promise.resolve(
        makeInspectorTask({ id: taskId, linkedOutputIds: ['output-1'] }),
      ),
    );
    mocks.ensurePlanningThread.mockResolvedValue({
      created: true,
      seeded: true,
      threadId: 'thread-1',
    });
    mocks.findOne.mockResolvedValue({
      identifier: 'TASK-99',
    });
    mocks.getExecutionById.mockResolvedValue({
      id: 'execution-1',
      metadata: {
        artifactReferences: ['output-1', 'output-2', 'output-3'],
        threadId: 'report-thread-1',
      },
    });
    mocks.findByIds.mockResolvedValue([
      {
        category: 'image',
        createdAt: '2026-01-01T00:00:00.000Z',
        id: 'output-1',
        isDeleted: false,
        metadataDescription: 'Primary generated image',
        metadataLabel: 'Hero image',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        category: 'image',
        createdAt: '2026-01-01T00:05:00.000Z',
        id: 'output-2',
        isDeleted: false,
        metadataDescription: 'Variant generated image',
        parent: 'output-1',
        promptText: 'Create a campaign image',
        updatedAt: '2026-01-01T00:05:00.000Z',
      },
    ]);
  });

  it('loads inbox tasks, opens the inspector, and executes task actions', async () => {
    // Opening is optimistic: the inspector must not disappear while the
    // router is still applying the taskId query update.
    mocks.replace.mockImplementation(() => {});

    render(<WorkspacePageContent section="inbox" />);

    expect(await screen.findByText('Campaign image')).toBeVisible();
    // Inbox chrome is the Container header (refresh + Filters), not the snapshot strip.
    expect(screen.queryByTestId('workspace-snapshot')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /filters/i })).toBeVisible();
    expect(
      screen.queryByRole('radio', { name: /unread/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /refresh/i })).toBeVisible();
    expect(mocks.subscribe).toHaveBeenCalled();

    fireEvent.click(
      screen.getByText('Campaign image').closest('tr') as HTMLElement,
    );

    expect(mocks.replace).toHaveBeenCalledWith(
      '/workspace/inbox?taskId=task-1',
      { scroll: false },
    );
    const taskInspector = await screen.findByTestId(
      'workspace-task-inspector',
      {},
      { timeout: 5000 },
    );
    expect(taskInspector).toBeVisible();
    selectTab(within(taskInspector).getByRole('radio', { name: 'Activity' }));
    expect(await screen.findByText('Generated image preview')).toBeVisible();
    expect(await screen.findByText('Visual continuity QA')).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Evidence frame 1' }),
    ).toHaveAttribute('href', 'https://cdn.example.com/task-clip-sheet.png');
    await waitFor(() => {
      expect(screen.getAllByText('Hero image').length).toBeGreaterThan(0);
    });
    expect(await screen.findByText('Open report thread')).toBeVisible();
    await waitFor(() => expect(mocks.findOne).toHaveBeenCalledWith('issue-1'));

    fireEvent.click(screen.getByRole('button', { name: 'Remove from kept' }));
    await waitFor(() =>
      expect(mocks.unkeepOutput).toHaveBeenCalledWith('task-1', 'output-1'),
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'Trash' })[0]);
    await waitFor(() =>
      expect(mocks.trashOutput).toHaveBeenCalledWith('task-1', 'output-1'),
    );

    // Secondary actions sit behind the More actions menu.
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
    const user = userEvent.setup();
    const openMoreActions = async () =>
      user.click(
        // The task's own menu, not the sub bar's "..." menu.
        screen
          .getAllByRole('button', { name: /more actions/i })
          .filter(
            (button) => !button.closest('[data-testid="section-topbar"]'),
          )[0],
      );

    await openMoreActions();
    await user.click(
      await screen.findByRole('menuitem', { name: 'Request Changes' }),
    );
    await waitFor(() =>
      expect(mocks.requestChanges).toHaveBeenCalledWith(
        'task-1',
        'Please revise this task from the workspace inbox.',
      ),
    );

    await openMoreActions();
    await user.click(await screen.findByRole('menuitem', { name: 'Dismiss' }));
    await waitFor(() => expect(mocks.dismiss).toHaveBeenCalledWith('task-1'));

    // Once the task leaves review, Plan Next Steps is the primary button.
    const primaryPlan = screen.queryByRole('button', {
      name: 'Plan Next Steps',
    });
    if (primaryPlan) {
      await user.click(primaryPlan);
    } else {
      await openMoreActions();
      await user.click(
        await screen.findByRole('menuitem', { name: 'Plan Next Steps' }),
      );
    }
    await waitFor(() =>
      expect(mocks.ensurePlanningThread).toHaveBeenCalledWith('task-1'),
    );
    expect(mocks.push).toHaveBeenCalledWith(
      '/acme-org/acme-creator/agent/thread-1',
    );
  });

  it('keeps the task inspector closed while URL cleanup is pending', async () => {
    mocks.searchParamsString = 'taskId=task-1';
    mocks.replace.mockImplementation(() => {});

    render(<WorkspacePageContent section="inbox" />);

    expect(await screen.findByTestId('workspace-task-inspector')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    await waitFor(() => {
      expect(
        screen.queryByTestId('workspace-task-inspector'),
      ).not.toBeInTheDocument();
    });
    expect(mocks.replace).toHaveBeenCalledWith('/workspace/inbox', {
      scroll: false,
    });
  });

  it('writes the chosen inbox status to ?status= and drops it for the default', async () => {
    // Radix menus need pointer capture and scrollIntoView, which jsdom lacks.
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
    const user = userEvent.setup();
    mocks.searchParamsString = 'taskId=task-1';

    const { rerender } = render(<WorkspacePageContent section="inbox" />);
    await user.click(await screen.findByRole('button', { name: /filters/i }));
    (await screen.findByRole('menuitem', { name: /^status/i })).focus();
    await user.keyboard('{ArrowRight}');
    await user.click(
      await screen.findByRole('menuitemradio', { name: /all/i }),
    );

    expect(mocks.replace).toHaveBeenCalledWith(
      '/workspace/inbox?taskId=task-1&status=all',
      { scroll: false },
    );

    rerender(<WorkspacePageContent section="inbox" />);
    await user.click(await screen.findByRole('button', { name: /filters/i }));
    (await screen.findByRole('menuitem', { name: /^status/i })).focus();
    await user.keyboard('{ArrowRight}');
    await user.click(
      await screen.findByRole('menuitemradio', { name: /unread/i }),
    );

    expect(mocks.replace).toHaveBeenLastCalledWith(
      '/workspace/inbox?taskId=task-1',
      { scroll: false },
    );
  });

  it('retains an Inbox status selected with a pointer held across frames', async () => {
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.scrollIntoView = vi.fn();
    const user = userEvent.setup({ delay: 25 });
    render(<WorkspacePageContent section="inbox" />);
    await user.click(await screen.findByRole('button', { name: /filters/i }));
    (await screen.findByRole('menuitem', { name: /^status/i })).focus();
    await user.keyboard('{ArrowRight}');
    const option = await screen.findByRole('menuitemradio', {
      name: /recent/i,
    });
    await user.pointer([
      { target: option, keys: '[MouseLeft>]' },
      { target: option, keys: '[/MouseLeft]' },
    ]);
    expect(mocks.replace).toHaveBeenLastCalledWith(
      '/workspace/inbox?status=recent',
      { scroll: false },
    );
  });

  it('marks individual rows and all inbox items read without opening the task', async () => {
    mocks.searchParamsString = 'status=all';
    render(<WorkspacePageContent section="inbox" />);
    expect(await screen.findByText('Campaign image')).toBeVisible();
    fireEvent.click(screen.getAllByRole('button', { name: 'Mark read' })[0]);
    expect(inboxReadMock.mutate).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'task-1' }),
    ]);
    expect(
      screen.queryByTestId('workspace-task-inspector'),
    ).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Mark all read' }),
    );
    expect(inboxReadMock.mutate).toHaveBeenCalledWith(null);
  });

  it('refreshes tasks and applies realtime workspace updates', async () => {
    let realtimeHandler: ((payload: unknown) => void) | null = null;
    mocks.subscribe.mockImplementation(
      (_path: string, handler: (payload: unknown) => void) => {
        realtimeHandler = handler;
        return vi.fn();
      },
    );

    mocks.searchParamsString = 'status=all';
    render(<WorkspacePageContent section="inbox" />);

    expect(await screen.findByText('Campaign image')).toBeVisible();
    fireEvent.click(screen.getAllByRole('button', { name: /refresh/i })[0]);
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));

    act(() => {
      realtimeHandler?.({
        event: {
          id: 'event-2',
          payload: { message: 'Queued from realtime' },
          timestamp: '2026-01-01T03:00:00.000Z',
          type: 'task_queued',
        },
        organizationId: 'org-1',
        task: makeTask({
          id: 'task-3',
          identifier: 'TASK-3',
          title: 'Realtime video task',
        }),
        taskId: 'task-3',
      });
    });

    expect(await screen.findByText('Realtime video task')).toBeVisible();
  });

  it('renders the overview surface with task streams, recent outputs, and operator links', async () => {
    mocks.workflowExecutions = [
      { creditsUsed: 4, id: 'execution-1', status: 'RUNNING' },
    ];

    render(
      <WorkspacePageContent
        section="overview"
        initialReviewInbox={{
          approvedCount: 1,
          changesRequestedCount: 1,
          pendingCount: 2,
          readyCount: 3,
          recentItems: [
            {
              createdAt: '2026-01-01T04:00:00.000Z',
              format: 'image',
              id: 'review-1',
              platform: 'instagram',
              reviewDecision: 'approved',
              summary: 'Approved hero image',
            },
            {
              createdAt: '2026-01-01T05:00:00.000Z',
              continuityQa: {
                clips: [
                  {
                    character: {
                      confidence: 0.91,
                      summary: 'Face shape changed.',
                      verdict: 'drift',
                    },
                    clipId: 'clip-2',
                    clipIndex: 1,
                    errors: [],
                    evidenceFrames: [
                      {
                        kind: 'contact_sheet',
                        url: 'https://cdn.example.com/clip-2-sheet.png',
                      },
                    ],
                    outfit: {
                      confidence: 0.8,
                      summary: 'Outfit changed.',
                      verdict: 'drift',
                    },
                    product: {
                      confidence: null,
                      summary: 'No product visible.',
                      verdict: 'not_assessed',
                    },
                  },
                ],
                completedAt: '2026-01-01T04:59:00.000Z',
                modelKey: 'openai/gpt-4.1-mini',
                projectId: 'clipper-project-1',
                referenceAssetIds: {
                  character: ['face-1'],
                  product: [],
                },
                runId: 'clipper-run-1',
                schemaVersion: 1,
                status: 'completed',
                summary: {
                  assessedClipCount: 1,
                  driftClipCount: 1,
                  errorClipCount: 0,
                  totalClipCount: 1,
                },
              },
              format: 'video',
              id: 'review-2',
              platform: 'tiktok',
              reviewDecision: 'request_changes',
              summary: 'Video needs edits',
            },
          ],
          rejectedCount: 0,
        }}
      />,
    );

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Overview',
      }),
    ).toHaveClass('sr-only');
    expect(screen.getByTestId('workspace-in-progress')).toBeVisible();
    expect(
      (await screen.findAllByText('Campaign image')).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText('Live runs')).toBeVisible();
    expect(screen.getByText('Approved hero image')).toBeVisible();
    expect(screen.getByText('Video needs edits')).toBeVisible();
    expect(screen.getByText(/Clip 2: character drift/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Evidence 1' })).toHaveAttribute(
      'href',
      'https://cdn.example.com/clip-2-sheet.png',
    );
    expect(screen.getByRole('link', { name: 'Open Review' })).toHaveAttribute(
      'href',
      '/acme-org/acme-creator/publishing/approvals',
    );
    // #5397: the "Open Inbox" link (`workspace-overview-sidebar.tsx`'s
    // "Recent activity" card) used to build a bare
    // `APP_ROUTES.WORKSPACE.INBOX` href, unlike its sibling links in
    // this same file, which already scope through `href()`.
    // `resolveWorkspaceShellRoute` only recognizes the scoped
    // `/:orgSlug/:brandSlug/workspace/...` pathname, so following that link
    // would have left the workspace inspector unable to activate.
    expect(screen.getByRole('link', { name: 'Open Inbox' })).toHaveAttribute(
      'href',
      '/acme-org/acme-creator/workspace/inbox',
    );
    expect(screen.getByText('Library snapshot')).toBeVisible();
    expect(screen.getByText('Overview', { selector: 'p' })).toBeVisible();
    expect(screen.getByText('Media')).toBeVisible();
    expect(screen.getByText('Audio + captions')).toBeVisible();
    expect(screen.getByText('Operator tools')).toBeVisible();
    expect(screen.getByLabelText('Studio')).toBeVisible();
  });

  it('removes Studio from operator tools when the capability is disabled', async () => {
    mocks.studioEnabled = false;

    render(<WorkspacePageContent section="overview" />);

    expect(await screen.findByText('Operator tools')).toBeVisible();
    expect(screen.queryByLabelText('Studio')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Agent')).toBeVisible();
    expect(screen.getByLabelText('Workflows')).toBeVisible();
  });

  it('wraps the overview inbox preview in the canonical dashboard card', async () => {
    render(<WorkspacePageContent section="overview" />);

    const inbox = await screen.findByTestId('workspace-inbox');

    expect(within(inbox).getByText('Inbox')).toBeInTheDocument();
    expect(
      within(inbox).getByText('Latest items waiting on your review.'),
    ).toBeInTheDocument();
  });

  it('surfaces a visible warning and Sentry breadcrumb when overview task loading stalls', async () => {
    vi.useFakeTimers();
    mocks.list.mockReturnValueOnce(new Promise(() => undefined));

    try {
      render(<WorkspacePageContent section="overview" />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(mocks.list).toHaveBeenCalledWith({});

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000);
      });

      expect(
        screen.getByText(
          'Workspace data is taking longer than expected. You can keep this page open or try again.',
        ),
      ).toBeVisible();
      expect(mocks.sentryAddBreadcrumb).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'workspace.overview',
          data: expect.objectContaining({
            scope: 'tasks',
            timeoutMs: 15_000,
          }),
          level: 'warning',
          message: 'Workspace overview data load timed out',
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
