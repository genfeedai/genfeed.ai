import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import '@testing-library/jest-dom/vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ExecutionDetailPage from './ExecutionDetailPage';

const mocks = vi.hoisted(() => ({
  findIngredients: (ids: string[]) =>
    new Map(
      ids.flatMap((id) => {
        const ingredient = mocks.ingredients.get(id);
        return ingredient ? [[id, ingredient]] : [];
      }),
    ),
  isLoadingMedia: false,
  getExecution: vi.fn(),
  getService: vi.fn(),
  download: vi.fn(),
  ingredients: new Map<string, unknown>(),
  notifyError: vi.fn(),
  openPostBatchModal: vi.fn(),
  resumeExecution: vi.fn(),
  submitApproval: vi.fn(),
  listExecutionOutputs: vi.fn(),
  href: vi.fn((path: string) => `/demo/FUDNEWS${path}`),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: mocks.href }),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getService,
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    useConfirmModal: () => ({ openConfirm: vi.fn() }),
    usePostModal: () => ({ openPostBatchModal: mocks.openPostBatchModal }),
  }),
);

vi.mock(
  '@genfeedai/hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions',
  () => ({
    useIngredientActions: ({
      onPublishIngredient,
    }: {
      onPublishIngredient: (ingredient: unknown) => void;
    }) => ({
      handlers: {
        handleDownload: mocks.download,
        handlePublish: onPublishIngredient,
      },
      loadingStates: { isDownloading: false },
    }),
  }),
);

vi.mock('@/hooks/media/use-ingredients-by-id', () => ({
  useIngredientLookup: (ids: string[]) => ({
    ingredients: mocks.findIngredients(ids),
    isLoading: mocks.isLoadingMedia,
  }),
  useIngredientsById: (ids: string[]) => mocks.findIngredients(ids),
}));

vi.mock('@genfeedai/hooks/media/use-authorized-media-preview', () => ({
  useAuthorizedMediaPreview: () => null,
}));

vi.mock('@hooks/media/use-authorized-media-preview', () => ({
  useAuthorizedMediaPreview: () => null,
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), info: vi.fn() },
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.notifyError }),
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

vi.mock('next/link', () => ({
  default: ({
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props}>{children}</a>
  ),
}));

const completedRun = {
  completedAt: '2026-08-19T09:05:00.000Z',
  createdAt: '2026-08-19T09:00:00.000Z',
  creditsUsed: 3,
  id: 'exec-1',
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
  'Invalid `prisma.workflowNodeClaim.findFirst()` invocation:\n\ncurrent transaction is aborted';

const failedRun = {
  ...completedRun,
  accounting: {
    actualCredits: null,
    actualProviderCostMicros: null,
    estimate: null,
    estimatedCredits: 3,
    estimatedProviderCostMicros: null,
    knownActualCredits: 65,
    knownProviderCostMicros: 430000,
    nodes: [],
    varianceCredits: null,
    varianceProviderCostMicros: null,
  },
  error: engineError,
  failedNodeId: 'portrait',
  failureReason: 'DATA_SAVE_FAILED',
  isResumable: true,
  nodeResults: [
    {
      error: engineError,
      nodeId: 'portrait',
      nodeType: 'aiAvatarVideo',
      startedAt: '2026-08-19T09:02:00.000Z',
      status: 'FAILED',
    },
    {
      completedAt: '2026-08-19T09:01:00.000Z',
      nodeId: 'speech',
      nodeType: 'textToSpeech',
      output: { audioUrl: 'https://cdn.example.com/speech.mp3' },
      startedAt: '2026-08-19T09:00:00.000Z',
      status: 'COMPLETED',
    },
  ],
  status: 'FAILED',
};

const waitingRun = {
  ...completedRun,
  completedAt: undefined,
  metadata: {
    eta: {
      currentPhase: 'Waiting for approval: Review',
      estimatedDurationMs: 90_000,
      etaConfidence: 'low',
    },
    pendingApproval: {
      nodeId: 'finalCheck',
      requestedAt: '2026-08-19T09:03:00.000Z',
    },
  },
  nodeResults: [
    {
      nodeId: 'finalCheck',
      nodeType: 'reviewGate',
      startedAt: '2026-08-19T09:03:00.000Z',
      status: 'RUNNING',
    },
  ],
  progress: 60,
  status: 'RUNNING',
};

function renderRun(executionId = 'exec-1', client = createTestQueryClient()) {
  return render(<ExecutionDetailPage executionId={executionId} />, {
    wrapper: queryClientWrapper(client),
  });
}

describe('ExecutionDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.ingredients.clear();
    mocks.getExecution.mockResolvedValue(completedRun);
    mocks.listExecutionOutputs.mockResolvedValue([]);
    mocks.resumeExecution.mockResolvedValue({
      message: 'Resumed',
      runId: 'exec-1',
      status: 'RUNNING',
    });
    mocks.getService.mockResolvedValue({
      getExecution: mocks.getExecution,
      listExecutionOutputs: mocks.listExecutionOutputs,
      resumeExecution: mocks.resumeExecution,
      submitApproval: mocks.submitApproval,
    });
  });

  it('keeps the same page header while the run loads and once it has loaded', async () => {
    let resolveRun: (run: typeof completedRun) => void = () => undefined;
    mocks.getExecution.mockReturnValue(
      new Promise((resolve) => {
        resolveRun = resolve;
      }),
    );
    renderRun();

    const chromeWhileLoading = screen
      .getByTestId('container')
      .getAttribute('data-module-chrome');
    await waitFor(() => expect(mocks.getExecution).toHaveBeenCalled());
    resolveRun(completedRun);
    await screen.findByText('Completed');

    expect(chromeWhileLoading).toBe('section-topbar');
    expect(screen.getByTestId('container')).toHaveAttribute(
      'data-module-chrome',
      chromeWhileLoading,
    );
  });

  it('leaves the way back to Runs to the breadcrumb, loading or loaded', async () => {
    const linksToRuns = () =>
      screen
        .queryAllByRole('link')
        .filter((link) =>
          link.getAttribute('href')?.endsWith('/automation/runs'),
        );
    let resolveExecution: (value: unknown) => void = () => {};
    mocks.getExecution.mockReturnValue(
      new Promise((resolve) => {
        resolveExecution = resolve;
      }),
    );
    renderRun();

    expect(linksToRuns()).toEqual([]);
    expect(
      screen.getByRole('status', { name: 'Loading run' }),
    ).toBeInTheDocument();

    resolveExecution(completedRun);
    expect(
      await screen.findByRole('heading', { name: 'Daily digest' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading run' })).toBeNull();
    expect(linksToRuns()).toEqual([]);
  });

  it('offers no workflow link or resume for a system run', async () => {
    mocks.getExecution.mockResolvedValue({
      ...failedRun,
      id: 'system-run',
      metadata: { isSystemAction: true },
      workflow: undefined,
    });
    renderRun('system-run');

    expect(await screen.findByText('Workflow unavailable')).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /automation\/workflows/ }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: 'Resume run' })).toBeNull();
  });

  it('shows the missing-run state for a JSON:API 404', async () => {
    mocks.getExecution.mockRejectedValue({
      errors: [{ status: '404', detail: 'Execution not found' }],
    });
    renderRun('missing-exec');

    expect(await screen.findByText('Run not found')).toBeInTheDocument();
  });

  it('keeps permission denial visible rather than calling the run missing', async () => {
    mocks.getExecution.mockRejectedValue({
      errors: [{ status: '403', detail: 'Access denied' }],
    });
    renderRun('denied-exec');

    expect(await screen.findByText('Access denied')).toBeInTheDocument();
    expect(
      screen.getByText('This run could not be loaded'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Run not found')).toBeNull();
  });

  it.each([
    ['CANCELLED', 'This run was cancelled by a person.'],
    ['TIMEOUT', 'This run was cancelled because it did not start in time.'],
    [null, 'This run was cancelled. The reason was not saved.'],
  ])('says why a run was cancelled (%s)', async (failureReason, message) => {
    mocks.getExecution.mockResolvedValue({
      ...completedRun,
      failureReason,
      status: 'CANCELLED',
    });
    renderRun();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('says the run waits for approval instead of running with time left', async () => {
    mocks.getExecution.mockResolvedValue(waitingRun);
    renderRun();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This run is waiting for approval',
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Final Check');
    // The run and the step it stopped at.
    expect(screen.getAllByText('Waiting for approval')).toHaveLength(2);
    expect(screen.queryByText('Running')).toBeNull();
    expect(screen.queryByText(/Usually takes/)).toBeNull();
  });

  it('still shows the time left of a run that is working', async () => {
    mocks.getExecution.mockResolvedValue({
      ...waitingRun,
      metadata: { ...waitingRun.metadata, pendingApproval: null },
    });
    renderRun();

    expect(await screen.findByText(/Usually takes/)).toBeInTheDocument();
    expect(screen.getAllByText('Running')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it.each([
    { button: 'Approve', isApproved: true, reason: undefined },
    { button: 'Reject', isApproved: false, reason: 'Rejected by a reviewer' },
  ])(
    '$button on the page sends the decision and shows the run move on',
    async ({ button, isApproved, reason }) => {
      mocks.getExecution.mockResolvedValue(waitingRun);
      mocks.submitApproval.mockImplementation(async () => {
        mocks.getExecution.mockResolvedValue(completedRun);
      });
      renderRun();

      await userEvent.click(
        await screen.findByRole('button', { name: button }),
      );

      expect(await screen.findByText('Completed')).toBeInTheDocument();
      expect(mocks.submitApproval).toHaveBeenCalledWith(
        'wf-1',
        'exec-1',
        'finalCheck',
        isApproved,
        reason,
        undefined,
      );
      expect(screen.queryByRole('button', { name: button })).toBeNull();
    },
  );

  it('says why a decision was not saved and lets the person try again', async () => {
    mocks.getExecution.mockResolvedValue(waitingRun);
    mocks.submitApproval.mockRejectedValue({
      errors: [{ status: '403', detail: 'Access denied' }],
    });
    renderRun();

    const approve = await screen.findByRole('button', { name: 'Approve' });
    await userEvent.click(approve);

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith('Access denied'),
    );
    await waitFor(() => expect(approve).toBeEnabled());
  });

  it('asks for no decision on a run cancelled while it waited', async () => {
    mocks.getExecution.mockResolvedValue({
      ...waitingRun,
      status: 'CANCELLED',
    });
    renderRun();

    expect(await screen.findByText('Cancelled')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it.each([
    ['CANCELLED', 'This run was cancelled by a person.'],
    ['TIMEOUT', 'This run was cancelled because it did not start in time.'],
    [null, 'This run was cancelled. The reason was not saved.'],
  ])('says why a run was cancelled (%s)', async (failureReason, message) => {
    mocks.getExecution.mockResolvedValue({
      ...completedRun,
      failureReason,
      status: 'CANCELLED',
    });
    renderRun();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('links a finished run to its workflow and offers no resume', async () => {
    renderRun();

    expect(
      await screen.findByRole('link', { name: 'Daily digest' }),
    ).toHaveAttribute(
      'href',
      '/demo/FUDNEWS/automation/workflows/wf-1?execution=exec-1',
    );
    expect(screen.queryByRole('button', { name: 'Resume run' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says where a failed run stopped and keeps the engine error out of sight', async () => {
    mocks.getExecution.mockResolvedValue(failedRun);
    renderRun();

    const alert = (
      await screen.findByText('This run stopped at Portrait')
    ).closest('[role="alert"]') as HTMLElement;
    expect(alert).toHaveTextContent(
      '1 step finished. Resuming continues from the step that failed.',
    );
    expect(alert).toHaveTextContent(
      'The result could not be saved. Check the library for missing output.',
    );
    expect(document.body).not.toHaveTextContent('prisma');
    expect(document.body).not.toHaveTextContent('transaction is aborted');
  });

  it('offers a check-only resume when every step finished but the run failed', async () => {
    mocks.getExecution.mockResolvedValue({
      ...failedRun,
      failedNodeId: null,
      nodeResults: failedRun.nodeResults.map((step) => ({
        ...step,
        error: undefined,
        status: 'COMPLETED',
      })),
    });
    renderRun();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '2 steps finished. Resuming checks the saved results and does not run any step again.',
    );
    expect(screen.getByRole('button', { name: 'Resume run' })).toBeEnabled();
  });

  it('says so when a resume could not recover the run', async () => {
    mocks.getExecution.mockResolvedValue(failedRun);
    mocks.resumeExecution.mockResolvedValue({
      message: 'Some outputs could not be verified. No steps were rerun.',
      runId: 'exec-1',
      status: 'FAILED',
    });
    renderRun();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Resume run' }),
    );

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        'This run could not be resumed. Try again.',
      ),
    );
  });

  it('measures the whole run, not its last continuation, and hides the estimate once credits are charged', async () => {
    mocks.getExecution.mockResolvedValue({
      ...failedRun,
      completedAt: '2026-08-22T02:52:00.112Z',
      durationMs: 112,
      startedAt: '2026-08-22T02:52:00.000Z',
    });
    const { container } = renderRun();

    await screen.findByText('This run stopped at Portrait');
    expect(container).toHaveTextContent('2d 17h');
    expect(container).not.toHaveTextContent('112ms');
    expect(container).toHaveTextContent('Aug 19');
    expect(container).not.toHaveTextContent('Aug 22');
    expect(container).not.toHaveTextContent('Estimated credits');
  });

  it('lists readable steps in run order and leaves unknown facts out', async () => {
    mocks.getExecution.mockResolvedValue(failedRun);
    const { container } = renderRun();

    const speech = await screen.findByText('Speech');
    const portrait = screen.getByText('Portrait');
    expect(
      speech.compareDocumentPosition(portrait) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText('AI Avatar Video')).toBeInTheDocument();
    expect(container).toHaveTextContent('Text To Speech');
    expect(screen.getByText('65')).toBeInTheDocument();
    expect(container).not.toHaveTextContent('Unavailable');
    expect(container).not.toHaveTextContent('Variance');
  });

  it('resumes a failed run and repaints it with its new status', async () => {
    mocks.getExecution.mockResolvedValue(failedRun);
    renderRun();
    const resume = await screen.findByRole('button', { name: 'Resume run' });

    mocks.getExecution.mockResolvedValue(completedRun);
    await userEvent.click(resume);

    await waitFor(() => {
      expect(screen.queryByText('This run stopped at Portrait')).toBeNull();
    });
    expect(mocks.resumeExecution).toHaveBeenCalledWith('wf-1', 'exec-1');
    expect(screen.getByText('Completed')).toBeInTheDocument();
  });

  it('reports a refused resume and keeps the run resumable', async () => {
    mocks.getExecution.mockResolvedValue(failedRun);
    mocks.resumeExecution.mockRejectedValue({
      errors: [{ status: '402', detail: 'Not enough credits' }],
    });
    renderRun();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Resume run' }),
    );

    await waitFor(() => {
      expect(mocks.notifyError).toHaveBeenCalledWith('Not enough credits');
    });
    expect(
      await screen.findByRole('button', { name: 'Resume run' }),
    ).toBeEnabled();
  });

  it('downloads the run as JSON', async () => {
    const createObjectURL = vi.fn((_: Blob) => 'blob:run');
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }),
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    renderRun();
    await screen.findByRole('heading', { name: 'Daily digest' });

    await userEvent.click(screen.getByRole('button', { name: /more/i }));
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Download JSON' }),
    );

    expect(click).toHaveBeenCalled();
    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    expect(JSON.parse(await blob.text())).toMatchObject({ id: 'exec-1' });
    click.mockRestore();
  });

  it('paints a run it already loaded straight away when you come back', async () => {
    const client = createTestQueryClient();
    const firstVisit = renderRun('exec-1', client);
    expect(
      await screen.findByRole('heading', { name: 'Daily digest' }),
    ).toBeInTheDocument();
    firstVisit.unmount();

    mocks.getExecution.mockReturnValue(new Promise(() => {}));
    renderRun('exec-1', client);

    expect(
      screen.getByRole('heading', { name: 'Daily digest' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading run' })).toBeNull();
  });

  describe('what the run made', () => {
    const videoId = 'cmf0video000000000000001';
    const referenceId = 'cmf0picture0000000000001';
    const videoRun = {
      ...completedRun,
      inputValues: { prompt: 'A lighthouse in a storm', image: referenceId },
      nodeResults: [
        {
          completedAt: '2026-08-19T09:04:00.000Z',
          nodeId: 'teaser',
          nodeType: 'videoGen',
          output: { id: videoId },
          startedAt: '2026-08-19T09:00:00.000Z',
          status: 'COMPLETED',
        },
        {
          completedAt: '2026-08-19T09:05:00.000Z',
          nodeId: 'caption',
          nodeType: 'llm',
          output: { text: 'Storm season is here.' },
          startedAt: '2026-08-19T09:04:00.000Z',
          status: 'COMPLETED',
        },
      ],
    };
    const video = {
      category: 'VIDEO',
      createdAt: '2026-08-19T09:04:00.000Z',
      id: videoId,
      ingredientUrl: 'https://media.example.com/teaser.mp4',
      metadataLabel: 'Lighthouse teaser',
      status: 'GENERATED',
    };
    const output = {
      category: 'VIDEO',
      id: videoId,
      isDeleted: false,
      nodeIds: ['teaser'],
    };

    beforeEach(() => {
      mocks.getExecution.mockResolvedValue(videoRun);
      mocks.listExecutionOutputs.mockResolvedValue([output]);
      mocks.ingredients.set(videoId, video);
    });

    it('plays the video before anything else and offers what to do with it', async () => {
      const { container } = renderRun();
      await screen.findByText('Lighthouse teaser');

      const headings = screen
        .getAllByRole('heading', { level: 2 })
        .map((heading) => heading.textContent);
      expect(headings).toEqual(['Outputs', 'What went in', 'Steps']);
      expect(container.querySelector('video')).not.toBeNull();
      expect(
        screen.getByRole('link', { name: 'Open in Library' }),
      ).toHaveAttribute('href', expect.stringContaining(videoId));

      await userEvent.click(
        screen.getByRole('button', { name: 'Use in a post' }),
      );
      expect(mocks.openPostBatchModal).toHaveBeenCalledWith(video);
      await userEvent.click(screen.getByRole('button', { name: 'Download' }));
      expect(mocks.download).toHaveBeenCalledWith(video);
    });

    it('shows the text it wrote as a result and beside its step', async () => {
      renderRun();

      expect(await screen.findAllByText('Storm season is here.')).toHaveLength(
        2,
      );
      expect(
        screen.getByRole('button', { name: 'Copy Caption' }),
      ).toBeInTheDocument();
    });

    it('shows the prompt and the picture it was given', async () => {
      mocks.ingredients.set(referenceId, {
        category: 'IMAGE',
        createdAt: '2026-08-01T09:00:00.000Z',
        id: referenceId,
        ingredientUrl: 'https://media.example.com/lighthouse.png',
        metadataLabel: 'Lighthouse photo',
        status: 'GENERATED',
      });
      renderRun();

      expect(
        await screen.findByRole('link', { name: 'Lighthouse photo' }),
      ).toHaveAttribute('href', expect.stringContaining(referenceId));
      expect(screen.getByText('A lighthouse in a storm')).toBeInTheDocument();
    });

    it('does not call a result missing while it still loads', async () => {
      mocks.ingredients.clear();
      mocks.isLoadingMedia = true;
      const { unmount } = renderRun();
      const missing = 'This result could not be loaded.';
      await screen.findByText('Video');
      expect(screen.queryByText(missing)).toBeNull();
      unmount();

      mocks.isLoadingMedia = false;
      renderRun();
      expect(await screen.findByText(missing)).toBeInTheDocument();
    });

    it('says a result was deleted and offers nothing to do with it', async () => {
      mocks.listExecutionOutputs.mockResolvedValue([
        { ...output, isDeleted: true },
      ]);
      renderRun();

      expect(
        // The step that made it says the same.
        await screen.findAllByText('This result was deleted from the Library.'),
      ).toHaveLength(2);
      expect(
        screen.queryByRole('link', { name: 'Open in Library' }),
      ).toBeNull();
      expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
    });

    describe('when it made several things', () => {
      const grid = (container: HTMLElement) =>
        container.querySelector('.grid.items-start') as HTMLElement;
      const add = (id: string, metadataLabel: string) =>
        mocks.ingredients.set(id, {
          ...video,
          category: 'IMAGE',
          id,
          metadataLabel,
        });

      it('gives the final result the page and puts what led to it below', async () => {
        add(referenceId, 'Opening frame');
        mocks.listExecutionOutputs.mockResolvedValue([
          output,
          {
            ...output,
            category: 'IMAGE',
            id: referenceId,
            nodeIds: ['frame'],
          },
        ]);
        const { container } = renderRun();
        await screen.findByText('Lighthouse teaser');

        expect(grid(container)).toHaveTextContent('Opening frame');
        expect(grid(container)).not.toHaveTextContent('Lighthouse teaser');
      });

      it('shows the versions of one step side by side', async () => {
        add(referenceId, 'Second version');
        mocks.listExecutionOutputs.mockResolvedValue([
          output,
          { ...output, category: 'IMAGE', id: referenceId },
        ]);
        const { container } = renderRun();
        await screen.findByText('Lighthouse teaser');

        expect(grid(container)).toHaveTextContent('Lighthouse teaser');
        expect(grid(container)).toHaveTextContent('Second version');
      });
    });

    it('does not count the wait for a late answer as time a step worked', async () => {
      mocks.getExecution.mockResolvedValue({
        ...videoRun,
        completedAt: '2026-08-19T09:01:35.000Z',
        nodeResults: [
          {
            ...videoRun.nodeResults[0],
            completedAt: '2026-08-22T02:01:35.000Z',
          },
        ],
        status: 'FAILED',
      });
      const { container } = renderRun();

      expect(
        await screen.findByText('Finished after the run had already ended.'),
      ).toBeInTheDocument();
      expect(container).toHaveTextContent('1m 35s');
      expect(container).not.toHaveTextContent('2d 17h');
    });
  });

  it.each([
    ['COMPLETED', 'This run finished without saving a result.'],
    ['FAILED', 'This run stopped before it made anything.'],
    ['CANCELLED', 'This run was cancelled before it made anything.'],
    ['RUNNING', 'Results appear here as steps finish.'],
  ])('says why a %s run has nothing to show', async (status, message) => {
    mocks.getExecution.mockResolvedValue({ ...completedRun, status });
    renderRun();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('does not promise steps for a run that ended without any', async () => {
    mocks.getExecution.mockResolvedValue({
      ...completedRun,
      nodeResults: [],
      status: 'CANCELLED',
    });
    renderRun();

    expect(await screen.findByText('No step ran.')).toBeInTheDocument();
  });
});
