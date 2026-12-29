import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import RunInspector from './RunInspector';

const mocks = vi.hoisted(() => ({
  openConfirm: vi.fn(),
  service: {
    cancel: vi.fn(),
    execute: vi.fn(),
    getCreditsEstimate: vi.fn(),
    getExecution: vi.fn(),
    listExecutionOutputs: vi.fn(),
    resumeExecution: vi.fn(),
    submitApproval: vi.fn(),
  },
  notify: { error: vi.fn(), success: vi.fn() },
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/demo${path}` }),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => mocks.service,
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm: mocks.openConfirm }) }),
);

vi.mock('@/hooks/media/use-ingredients-by-id', () => ({
  useIngredientLookup: () => ({
    ingredients: new Map([
      ['video-1', { id: 'video-1', metadataLabel: 'Podcast teaser' }],
    ]),
    isLoading: false,
  }),
  useIngredientsById: () => new Map(),
}));

vi.mock(
  '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail',
  () => ({ default: () => null }),
);

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => mocks.notify },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

const completedRun = {
  completedAt: '2026-08-19T09:05:00.000Z',
  createdAt: '2026-08-19T09:00:00.000Z',
  creditsUsed: 3,
  id: 'exec-1',
  inputValues: { topic: 'Launch' },
  nodeResults: [],
  progress: 100,
  startedAt: '2026-08-19T09:00:00.000Z',
  status: 'COMPLETED',
  trigger: 'manual',
  updatedAt: '2026-08-19T09:05:00.000Z',
  workflow: { id: 'wf-1', label: 'Daily digest' },
  workflowId: 'wf-1',
};

const engineError =
  'Invalid `prisma.metadata.update()` invocation: current transaction is aborted';

const failedRun = {
  ...completedRun,
  error: engineError,
  failedNodeId: 'node-3',
  failureReason: 'DATA_SAVE_FAILED',
  isResumable: true,
  nodeResults: [
    {
      error: engineError,
      nodeId: 'node-3',
      nodeType: 'aiAvatarVideo',
      startedAt: '2026-08-19T09:02:00.000Z',
      status: 'FAILED',
    },
  ],
  status: 'FAILED',
};

const primary = (name: string) => screen.findByRole('button', { name });
const menuItems = async () => {
  await userEvent.click(screen.getByRole('button', { name: /more/i }));
  return (await screen.findAllByRole('menuitem')).map((i) => i.textContent);
};

function renderInspector() {
  return render(<RunInspector label="Daily digest" runId="exec-1" />, {
    wrapper: queryClientWrapper(createTestQueryClient()),
  });
}

describe('RunInspector', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.service.getExecution.mockResolvedValue(completedRun);
    mocks.service.listExecutionOutputs.mockResolvedValue([]);
    mocks.service.getCreditsEstimate.mockResolvedValue({
      availableCredits: 1000,
      hasInsufficientCredits: false,
      totalCredits: 12,
    });
    mocks.service.execute.mockResolvedValue({});
    mocks.service.cancel.mockResolvedValue({});
  });

  it('lets a person approve a waiting run from the panel', async () => {
    mocks.service.getExecution.mockResolvedValue({
      ...completedRun,
      metadata: { pendingApproval: { nodeId: 'finalCheck' } },
      status: 'RUNNING',
    });
    mocks.service.submitApproval.mockImplementation(async () => {
      mocks.service.getExecution.mockResolvedValue(completedRun);
    });
    renderInspector();

    expect(await screen.findByText('Waiting for approval')).toBeInTheDocument();
    expect(screen.queryByText('Running')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));

    expect(await screen.findByText('Completed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('links each media the run made to its asset in the Library', async () => {
    mocks.service.listExecutionOutputs.mockResolvedValue([
      { category: 'VIDEO', id: 'video-1', isDeleted: false, nodeIds: [] },
    ]);
    renderInspector();

    expect(
      await screen.findByRole('link', { name: 'Podcast teaser' }),
    ).toHaveAttribute('href', expect.stringContaining('asset=video-1'));
  });

  it('explains a failure in plain words and offers to resume it', async () => {
    mocks.service.getExecution.mockResolvedValue(failedRun);
    renderInspector();

    expect(await primary('Resume run')).toBeEnabled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The result could not be saved.',
    );
    expect(document.body).not.toHaveTextContent('prisma');
    expect(document.body).not.toHaveTextContent('node-3');
  });

  it('shows the status of a run once', async () => {
    renderInspector();

    await screen.findByTestId('run-inspector');
    expect(screen.getAllByText('Completed')).toHaveLength(1);
  });

  it('cancels an active run and offers neither resume nor run again', async () => {
    mocks.service.getExecution.mockResolvedValue({
      ...completedRun,
      completedAt: undefined,
      status: 'RUNNING',
    });
    renderInspector();

    const cancel = await primary('Cancel run');
    expect(screen.queryByRole('button', { name: 'Resume run' })).toBeNull();
    const items = await menuItems();
    expect(items).not.toContain('Run again');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(cancel);

    await waitFor(() =>
      expect(mocks.service.cancel).toHaveBeenCalledWith('exec-1'),
    );
  });

  it('prices a run again with the inputs of that run', async () => {
    mocks.service.getCreditsEstimate.mockImplementation(
      async (_workflowId: string, options?: { runId?: string }) => ({
        availableCredits: 20,
        breakdown: [],
        hasInsufficientCredits: options?.runId !== 'exec-1',
        totalCredits: options?.runId === 'exec-1' ? 12 : 48,
      }),
    );
    renderInspector();
    await userEvent.click(await primary('Run again'));

    await waitFor(() => expect(mocks.openConfirm).toHaveBeenCalled());
    expect(mocks.openConfirm.mock.calls[0]?.[0].message).toContain(
      'uses about 60% of your remaining usage',
    );
  });

  it('starts a run again only after it is confirmed', async () => {
    renderInspector();
    await userEvent.click(await primary('Run again'));

    await waitFor(() => expect(mocks.openConfirm).toHaveBeenCalled());
    const question = mocks.openConfirm.mock.calls[0]?.[0];
    expect(question.message).toContain('counts toward your usage');
    expect(question.message).not.toMatch(/\d/);
    expect(mocks.service.execute).not.toHaveBeenCalled();

    await question.onConfirm();
    expect(mocks.service.execute).toHaveBeenCalledWith('wf-1', {
      inputValues: { topic: 'Launch' },
    });
  });

  it('names no share when the run cannot be priced', async () => {
    mocks.service.getCreditsEstimate.mockResolvedValue({
      hasInsufficientCredits: false,
      totalCredits: null,
    });
    renderInspector();
    await userEvent.click(await primary('Run again'));

    await waitFor(() => expect(mocks.openConfirm).toHaveBeenCalled());
    const { message } = mocks.openConfirm.mock.calls[0][0];
    expect(message).toContain('counts toward your usage');
    expect(message).not.toMatch(/\d/);
  });

  it('refuses to run again when the credits do not cover it', async () => {
    mocks.service.getCreditsEstimate.mockResolvedValue({
      hasInsufficientCredits: true,
      totalCredits: 12,
    });
    renderInspector();
    await userEvent.click(await primary('Run again'));

    await waitFor(() => expect(mocks.notify.error).toHaveBeenCalled());
    expect(mocks.openConfirm).not.toHaveBeenCalled();
  });

  it('offers a system run no workflow, run again or resume', async () => {
    mocks.service.getExecution.mockResolvedValue({
      ...failedRun,
      metadata: { isSystemAction: true },
    });
    renderInspector();

    const inspector = await screen.findByTestId('run-inspector');
    expect(
      within(inspector).getByRole('link', { name: 'Open full page' }),
    ).toHaveAttribute('href', '/acme/demo/automation/runs/exec-1');
    expect(await menuItems()).toEqual(['Download JSON']);
  });
});
