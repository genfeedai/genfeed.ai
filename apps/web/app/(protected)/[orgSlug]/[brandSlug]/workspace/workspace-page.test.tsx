import '@testing-library/jest-dom/vitest';
import { queryClientWrapper } from '@app-tests/query-client.harness';
import { VoiceProvider } from '@genfeedai/contracts';
import type { HeyGenAvatarRef } from '@genfeedai/contracts/interfaces';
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
import { dispatchOpenTaskComposer } from '@/lib/workspace/task-composer-events';
import type { WorkspaceTaskDetailProps } from '@/props/workspace/workspace-task-inspector.props';
import WorkspacePageContent from './workspace-page';

function render(ui: ReactElement) {
  return renderWithoutQueryClient(ui, { wrapper: queryClientWrapper() });
}

const facecamAvatarRef: HeyGenAvatarRef = {
  version: 1,
  source: 'heygen-look',
  provider: 'heygen',
  lookId: 'avatar-42',
  label: 'Default Avatar',
  ownership: 'public',
  groupId: null,
  preview: null,
  avatarType: 'avatar',
  supportedEngines: ['AvatarIV'],
  readiness: {
    usable: true,
    reason: null,
    lookStatus: 'completed',
    groupStatus: null,
    consentStatus: null,
  },
  connection: { provider: 'heygen', kind: 'platform', organizationId: 'org-1' },
};
const facecamVoiceRef = {
  source: 'catalog' as const,
  provider: VoiceProvider.HEYGEN,
  externalVoiceId: 'voice-99',
  label: 'Default Voice',
  preview: null,
  ownership: 'public' as const,
  connection: facecamAvatarRef.connection,
};

vi.mock('@/hooks/data/integrations/use-heygen-catalog', () => ({
  useHeyGenCatalog: () => ({
    avatars: [
      {
        avatarId: 'avatar-42',
        name: 'Default Avatar',
        preview: '',
        index: 0,
        avatarRef: facecamAvatarRef,
      },
    ],
    voices: [
      {
        voiceId: 'voice-99',
        name: 'Default Voice',
        preview: '',
        index: 0,
        ownership: 'public',
        connection: facecamAvatarRef.connection,
      },
    ],
    isLoading: false,
    error: null,
  }),
}));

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
    selectionOrigin,
    ...detailProps
  }: WorkspaceTaskDetailProps & {
    onClose: () => void;
    selectionOrigin?: string;
  }) {
    if (!detailProps.task) {
      return null;
    }

    return (
      <div data-selection-origin={selectionOrigin} data-testid="task-rail">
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
  createChildTasks: vi.fn(),
  createTask: vi.fn(),
  dismiss: vi.fn(),
  ensurePlanningThread: vi.fn(),
  findByIds: vi.fn(),
  findOne: vi.fn(),
  getClonedVoices: vi.fn(),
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
    brandId: 'brand-1',
    brands: [
      {
        id: 'brand-1',
        label: 'Moonrise Studio',
        name: null,
        slug: 'acme-creator',
        organization: { id: 'org-1', slug: 'acme-org' },
      },
    ],
    organizationId: 'org-1',
    selectedBrand: {
      agentConfig: {
        defaultAvatarRef: facecamAvatarRef,
        defaultVoiceRef: facecamVoiceRef,
      },
      id: 'brand-1',
      label: 'Moonrise Studio',
      name: null,
    },
  }),
  useBrandId: () => 'brand-1',
}));

vi.mock('@helpers/auth/auth.helper', () => ({
  getPlaywrightAuthState: vi.fn(() => null),
  resolveAuthToken: mocks.resolveAuthToken,
  resolveRequiredAuthToken: (...args: unknown[]) =>
    mocks.resolveAuthToken(...args),
}));

vi.mock('@/hooks/utils/use-websocket-prompt/use-websocket-prompt', () => ({
  useWebsocketPrompt: () => vi.fn(),
}));

vi.mock('@services/ingredients/voice-clone.service', () => ({
  VoiceCloneService: {
    getInstance: vi.fn(() => ({
      getClonedVoices: mocks.getClonedVoices,
    })),
  },
}));

// The TipTap editor and Radix select need a real DOM layout; plain form
// controls keep the composer tests on the composer flow.
vi.mock('@ui/prompt-editor/PromptEditor', () => ({
  default: ({
    ariaLabel,
    onSubmit,
    onValueChange,
    placeholder,
    value,
  }: {
    ariaLabel?: string;
    onSubmit?: () => void;
    onValueChange?: (value: string) => void;
    placeholder?: string;
    value?: string;
  }) => (
    <textarea
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onValueChange?.(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          onSubmit?.();
        }
      }}
    />
  ),
}));

vi.mock('@ui/prompt-bars/components/toolbar/PromptBarCompactSelect', () => ({
  default: ({
    ariaLabel,
    onChange,
    options,
    value,
  }: {
    ariaLabel: string;
    onChange: (value: string) => void;
    options: Array<{ label: string; value: string }>;
    value: string;
  }) => (
    <select
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));

vi.mock('@tiptap/react', () => ({
  EditorContent: ({
    editor,
  }: {
    editor?: {
      options?: { editorProps?: { attributes?: Record<string, string> } };
    };
  }) => (
    <div
      data-testid="editor-content"
      data-aria-label={editor?.options?.editorProps?.attributes?.['aria-label']}
    />
  ),
  ReactRenderer: class {
    public element = document.createElement('div');
    public ref = { onKeyDown: vi.fn() };
    public destroy() {}
    public updateProps() {}
  },
  useEditor: () => ({
    commands: {
      clearContent: vi.fn(),
    },
    options: {
      editorProps: {
        attributes: {
          'aria-label': 'Target brand',
        },
      },
    },
  }),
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
        createChildTasks: mocks.createChildTasks,
        createTask: mocks.createTask,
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

  describe('task composer and inspector flows', () => {
    function buildTask(overrides: Record<string, unknown> = {}) {
      return {
        createdAt: '2026-03-30T10:00:00.000Z',
        executionPathUsed: 'agent_orchestrator',
        id: 'task-1',
        linkedApprovalIds: [],
        linkedOutputIds: [],
        linkedExecutionIds: [],
        organizationId: 'org-1',
        outputType: 'ingredient',
        platforms: [],
        priority: 'normal',
        request: 'Draft a launch plan',
        reviewState: 'none',
        reviewTriggered: false,
        routingSummary: 'Auto-routed',
        skillsUsed: [],
        skillVariantIds: [],
        status: 'triaged',
        title: 'Draft a launch plan',
        updatedAt: '2026-03-30T10:00:00.000Z',
        userId: 'user-1',
        ...overrides,
      };
    }

    function renderInbox(status?: 'all' | 'recent') {
      mocks.searchParamsString = status ? `status=${status}` : '';
      return render(<WorkspacePageContent section="inbox" />);
    }

    async function openTaskComposerFromSidebar() {
      act(() => {
        dispatchOpenTaskComposer();
      });
      expect(
        await screen.findByText(
          'New Task',
          {},
          {
            timeout: 5000,
          },
        ),
      ).toBeInTheDocument();
    }

    async function openMoreActions(inspector: HTMLElement) {
      const user = userEvent.setup();
      await user.click(
        within(inspector).getByRole('button', { name: /more actions/i }),
      );
      return user;
    }

    beforeEach(() => {
      // Radix menus need pointer capture and scrollIntoView, which jsdom lacks.
      Element.prototype.hasPointerCapture = vi.fn(() => false);
      Element.prototype.releasePointerCapture = vi.fn();
      Element.prototype.scrollIntoView = vi.fn();
      window.history.replaceState({}, '', '/workspace');
      mocks.getToken.mockResolvedValue('authProvider-token');
      mocks.resolveAuthToken.mockResolvedValue('api-token');
      mocks.list.mockResolvedValue([]);
      mocks.createTask.mockResolvedValue(buildTask());
      mocks.ensurePlanningThread.mockResolvedValue({
        created: true,
        seeded: true,
        threadId: 'thread-plan-123',
      });
      mocks.getExecutionById.mockResolvedValue({
        id: 'execution-1',
        metadata: {
          artifactReferences: ['ingredient-1'],
          threadId: 'thread-report-123',
        },
      });
      mocks.getClonedVoices.mockResolvedValue([]);
      mocks.findByIds.mockResolvedValue([
        {
          category: 'ingredient',
          id: 'ingredient-1',
          metadataDescription: 'Hook variants for the campaign brief.',
          metadataLabel: 'Campaign Hook Pack',
          promptText: 'Create three launch-ready hooks.',
        },
      ]);
      mocks.findOne.mockResolvedValue({
        id: 'issue-1',
        identifier: 'GEN-42',
      });
    });

    it('renders the overview layout without duplicate workspace tabs', async () => {
      mocks.list.mockResolvedValueOnce([buildTask()]);

      render(<WorkspacePageContent section="overview" />);

      await waitFor(() => {
        expect(mocks.list).toHaveBeenCalledWith({});
      });

      expect(
        screen.getByRole('heading', { level: 1, name: 'Overview' }),
      ).toHaveClass('sr-only');
      expect(screen.getByTestId('dashboard-stats-strip')).toBeInTheDocument();
      expect(screen.queryByTestId('workspace-nav')).not.toBeInTheDocument();
    });

    it('does not expose a direct header task composer action on the dashboard', async () => {
      render(<WorkspacePageContent section="overview" />);

      await waitFor(() => {
        expect(mocks.list).toHaveBeenCalledWith({});
      });

      expect(
        screen.queryByRole('button', { name: /^new task$/i }),
      ).not.toBeInTheDocument();
    });

    it('keeps the inbox content mounted while the first task list loads', async () => {
      let resolveTasks: (tasks: ReturnType<typeof buildTask>[]) => void = () =>
        undefined;
      mocks.list.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveTasks = resolve;
        }),
      );

      renderInbox('all');

      expect(screen.getByTestId('workspace-inbox')).toHaveAttribute(
        'aria-busy',
        'true',
      );
      // Status is a Filters option on the Container header chrome (shared with Tasks).
      expect(
        screen.getByRole('button', { name: /filters/i }),
      ).toBeInTheDocument();
      expect(screen.queryByText('No inbox items yet.')).not.toBeInTheDocument();

      resolveTasks([
        buildTask({
          id: 'task-first-load',
          reviewState: 'pending_approval',
          status: 'needs_review',
          title: 'Loaded after first fetch',
        }),
      ]);

      await waitFor(() => {
        expect(
          screen.getByText('Loaded after first fetch'),
        ).toBeInTheDocument();
      });
      expect(screen.getByTestId('workspace-inbox')).toHaveAttribute(
        'aria-busy',
        'false',
      );
    });

    it('opens the task composer for a sidebar request made before the page mounted', async () => {
      dispatchOpenTaskComposer();

      render(<WorkspacePageContent section="overview" />);

      expect(
        await screen.findByText('New Task', {}, { timeout: 5000 }),
      ).toBeInTheDocument();
    });

    it('opens the task composer modal when the sidebar requests a new task', async () => {
      render(<WorkspacePageContent section="overview" />);

      await waitFor(() => {
        expect(mocks.list).toHaveBeenCalledWith({});
      });

      await openTaskComposerFromSidebar();
    });

    it('creates a task from the modal composer', async () => {
      render(<WorkspacePageContent section="overview" />);

      await waitFor(() => {
        expect(mocks.list).toHaveBeenCalledWith({});
      });

      await openTaskComposerFromSidebar();

      fireEvent.change(
        screen.getByPlaceholderText(
          /create three thumbnail directions for our next launch/i,
        ),
        {
          target: { value: 'Create a product launch brief' },
        },
      );
      fireEvent.click(screen.getByRole('button', { name: /create task/i }));

      await waitFor(() => {
        expect(mocks.createTask).toHaveBeenCalledWith(
          expect.objectContaining({
            brandId: 'brand-1',
            outputType: 'ingredient',
            request: 'Create a product launch brief',
          }),
        );
      });
    });

    it('includes saved native avatar and voice references when the Facecam preset is selected', async () => {
      render(<WorkspacePageContent section="overview" />);

      await waitFor(() => {
        expect(mocks.list).toHaveBeenCalledWith({});
      });

      await openTaskComposerFromSidebar();

      fireEvent.change(
        screen.getByPlaceholderText(
          /create three thumbnail directions for our next launch/i,
        ),
        {
          target: { value: 'Hello from Genfeed, this is a facecam test.' },
        },
      );

      // Select the Facecam output type in the composer toolbar
      fireEvent.change(screen.getByRole('combobox', { name: 'Output type' }), {
        target: { value: 'facecam' },
      });

      fireEvent.click(screen.getByRole('button', { name: /create task/i }));

      await waitFor(() => {
        expect(mocks.createTask).toHaveBeenCalledWith(
          expect.objectContaining({
            brandId: 'brand-1',
            avatarRef: facecamAvatarRef,
            outputType: 'facecam',
            request: 'Hello from Genfeed, this is a facecam test.',
            voiceRef: facecamVoiceRef,
          }),
        );
      });
    });

    it('opens the canonical planning conversation from the task inspector', async () => {
      mocks.list.mockResolvedValue([
        buildTask({
          id: 'task-plan-1',
          planningThreadId: undefined,
          reviewState: 'pending_approval',
          status: 'needs_review',
          title: 'Launch planning task',
        }),
      ]);

      renderInbox('all');

      await waitFor(() => {
        expect(mocks.list).toHaveBeenCalledWith({});
      });

      const [launchPlanningTaskButton] = screen.getAllByText(
        'Launch planning task',
      );

      expect(launchPlanningTaskButton).toBeDefined();
      fireEvent.click(launchPlanningTaskButton.closest('tr') as HTMLElement);

      await waitFor(() => {
        expect(
          screen.getByTestId('workspace-task-inspector'),
        ).toBeInTheDocument();
      });

      const inspector = screen.getByTestId('workspace-task-inspector');
      const primary = within(inspector).queryByRole('button', {
        name: /plan next steps/i,
      });
      if (primary) {
        fireEvent.click(primary);
      } else {
        const user = await openMoreActions(inspector);
        await user.click(
          await screen.findByRole('menuitem', { name: /plan next steps/i }),
        );
      }

      await waitFor(() => {
        expect(mocks.ensurePlanningThread).toHaveBeenCalledWith('task-plan-1');
      });

      expect(mocks.push).toHaveBeenCalledWith(
        '/acme-org/~/agent/thread-plan-123',
      );
    });

    it('filters the dedicated inbox page by status', async () => {
      mocks.list.mockResolvedValue([
        buildTask({
          id: 'task-review',
          reviewState: 'pending_approval',
          status: 'needs_review',
          title: 'Review launch draft',
        }),
        buildTask({
          id: 'task-done',
          reviewState: 'approved',
          status: 'completed',
          title: 'Published recap',
        }),
      ]);

      const { rerender } = renderInbox();

      await waitFor(() => {
        expect(mocks.list).toHaveBeenCalledWith({});
      });

      expect(
        screen.queryByTestId('workspace-snapshot'),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('workspace-advanced-tools'),
      ).not.toBeInTheDocument();
      // Status is a Filters option, not tabs.
      expect(screen.getByRole('button', { name: /filters/i })).toBeVisible();
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();

      expect(screen.getByText('Review launch draft')).toBeInTheDocument();
      expect(screen.queryByText('Published recap')).not.toBeInTheDocument();

      mocks.searchParamsString = 'status=all';
      rerender(<WorkspacePageContent section="inbox" />);

      expect(screen.getByText('Published recap')).toBeInTheDocument();
    });

    it('shows the empty recent inbox', async () => {
      mocks.list.mockResolvedValue([]);

      renderInbox('recent');

      expect(
        await screen.findByText('No inbox activity yet'),
      ).toBeInTheDocument();
    });

    it('opens the inspector sheet for inbox items', async () => {
      mocks.list.mockResolvedValue([
        buildTask({
          id: 'task-activity-1',
          reviewState: 'pending_approval',
          status: 'needs_review',
          title: 'Investigate launch comment thread',
        }),
      ]);

      renderInbox('all');

      await waitFor(() => {
        expect(mocks.list).toHaveBeenCalledWith({});
      });

      fireEvent.click(
        screen
          .getByText('Investigate launch comment thread')
          .closest('tr') as HTMLElement,
      );

      await waitFor(() => {
        expect(
          screen.getByTestId('workspace-task-inspector'),
        ).toBeInTheDocument();
      });

      expect(
        within(screen.getByTestId('workspace-task-inspector')).getByText(
          'Investigate launch comment thread',
        ),
      ).toBeInTheDocument();
    });

    it('links the inbox task name to its task page without opening the inspector', async () => {
      mocks.list.mockResolvedValue([
        buildTask({
          id: 'task-link-1',
          identifier: 'GEN-7',
          title: 'Plan the launch week',
        }),
      ]);

      renderInbox('all');

      const link = await screen.findByRole('link', {
        name: 'Plan the launch week',
      });
      expect(link).toHaveAttribute(
        'href',
        '/acme-org/acme-creator/workspace/tasks/GEN-7',
      );

      fireEvent.click(link);

      expect(
        screen.queryByTestId('workspace-task-inspector'),
      ).not.toBeInTheDocument();
    });

    it('treats a task restored from the URL after a closed tap as automatic', async () => {
      mocks.list.mockResolvedValue([
        buildTask({
          id: 'task-activity-1',
          title: 'Investigate launch comment thread',
        }),
      ]);

      const { rerender } = renderInbox('all');
      await waitFor(() => {
        expect(mocks.list).toHaveBeenCalledWith({});
      });

      fireEvent.click(
        screen
          .getByText('Investigate launch comment thread')
          .closest('tr') as HTMLElement,
      );
      await waitFor(() => {
        expect(screen.getByTestId('task-rail')).toHaveAttribute(
          'data-selection-origin',
          'user',
        );
      });

      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      await waitFor(() => {
        expect(screen.queryByTestId('task-rail')).toBeNull();
      });

      // Back/forward restores the same task without a tap.
      mocks.searchParamsString = 'status=all&taskId=task-activity-1';
      try {
        rerender(<WorkspacePageContent section="inbox" />);
        await waitFor(() => {
          expect(screen.getByTestId('task-rail')).toHaveAttribute(
            'data-selection-origin',
            'automatic',
          );
        });
      } finally {
        mocks.searchParamsString = '';
      }
    });

    it('surfaces the linked report thread for completed task reviews', async () => {
      mocks.list.mockResolvedValue([
        buildTask({
          id: 'task-report-1',
          linkedExecutionIds: ['execution-1'],
          reviewState: 'approved',
          status: 'completed',
          title: 'TikTok trend report',
        }),
      ]);

      renderInbox('all');

      await waitFor(() => {
        expect(mocks.list).toHaveBeenCalledWith({});
      });

      fireEvent.click(
        screen.getByText('TikTok trend report').closest('tr') as HTMLElement,
      );

      await waitFor(() => {
        expect(
          screen.getByTestId('workspace-task-inspector'),
        ).toBeInTheDocument();
      });

      await waitFor(() => {
        expect(mocks.getExecutionById).toHaveBeenCalledWith('execution-1');
      });

      const reportInspector = screen.getByTestId('workspace-task-inspector');
      selectTab(
        within(reportInspector).getByRole('radio', { name: 'Activity' }),
      );

      expect(
        within(reportInspector).getByRole('link', {
          name: 'Open report thread',
        }),
      ).toHaveAttribute('href', '/acme-org/~/agent/thread-report-123');

      selectTab(
        within(reportInspector).getByRole('radio', { name: 'Records' }),
      );

      await waitFor(() => {
        expect(
          within(reportInspector).getByText('Report threads: 1'),
        ).toBeInTheDocument();
      });
      await openMoreActions(screen.getByTestId('workspace-task-inspector'));
      expect(
        await screen.findByRole('menuitem', { name: 'Open Report' }),
      ).toHaveAttribute('href', '/acme-org/~/agent/thread-report-123');
    });

    it('renders linked ingredient outputs inside the task inspector', async () => {
      mocks.list.mockResolvedValue([
        buildTask({
          id: 'task-output-1',
          linkedOutputIds: ['ingredient-1'],
          reviewState: 'approved',
          status: 'completed',
          title: 'Launch ingredient output',
        }),
      ]);

      renderInbox('all');

      await waitFor(() => {
        expect(mocks.list).toHaveBeenCalledWith({});
      });

      fireEvent.click(
        screen
          .getByText('Launch ingredient output')
          .closest('tr') as HTMLElement,
      );

      await waitFor(() => {
        expect(
          screen.getByTestId('workspace-task-inspector'),
        ).toBeInTheDocument();
      });

      await waitFor(() => {
        expect(mocks.findByIds).toHaveBeenCalledWith(['ingredient-1']);
      });

      const inspector = screen.getByTestId('workspace-task-inspector');
      selectTab(within(inspector).getByRole('radio', { name: 'Activity' }));

      expect(
        within(inspector).getByText('Generated outputs'),
      ).toBeInTheDocument();
      const linkedOutputs = within(inspector).getByTestId(
        'workspace-task-linked-outputs',
      );

      expect(linkedOutputs).toBeInTheDocument();
      expect(
        within(linkedOutputs).getAllByText('Campaign Hook Pack').length,
      ).toBeGreaterThan(0);
      expect(
        within(linkedOutputs).getByText(
          'Hook variants for the campaign brief.',
        ),
      ).toBeInTheDocument();
      expect(
        within(inspector).getByRole('link', { name: 'Open library' }),
      ).toHaveAttribute('href', '/acme-org/acme-creator/library/assets');
    });

    it('surfaces the linked issue deep-link inside the task inspector', async () => {
      mocks.list.mockResolvedValue([
        buildTask({
          id: 'task-issue-1',
          linkedIssueId: 'issue-1',
          reviewState: 'pending_approval',
          status: 'needs_review',
          title: 'Review linked issue',
        }),
      ]);

      renderInbox();

      await waitFor(() => {
        expect(mocks.list).toHaveBeenCalledWith({});
      });

      fireEvent.click(
        screen.getByText('Review linked issue').closest('tr') as HTMLElement,
      );

      await waitFor(() => {
        expect(
          screen.getByTestId('workspace-task-inspector'),
        ).toBeInTheDocument();
      });

      await waitFor(() => {
        expect(mocks.findOne).toHaveBeenCalledWith('issue-1');
      });

      const inspector = screen.getByTestId('workspace-task-inspector');

      selectTab(within(inspector).getByRole('radio', { name: 'Records' }));
      expect(within(inspector).getByText('Issue: GEN-42')).toBeInTheDocument();

      await openMoreActions(inspector);
      expect(
        await screen.findByRole('menuitem', { name: 'Open Issue' }),
      ).toHaveAttribute(
        'href',
        '/acme-org/acme-creator/workspace/tasks/GEN-42',
      );
    });
  });
});
