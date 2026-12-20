import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import {
  fireEvent,
  render as renderBare,
  screen,
  waitFor,
} from '@testing-library/react';
import { metaLineText } from '@ui/typography/meta-line.testing';
import type { ReactElement, ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const service = vi.hoisted(() => ({
  get: vi.fn(),
  getExecution: vi.fn(),
  resumeExecution: vi.fn(),
  submitApproval: vi.fn(),
}));
const getService = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getService,
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

vi.mock('@ui/primitives/button', () => ({
  Button: ({
    children,
    disabled,
    onClick,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onClick?: () => void;
  }) => (
    <button disabled={disabled} onClick={onClick} type="button">
      {children}
    </button>
  ),
}));

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => router,
}));

import { WorkflowSurfaceInspector } from './WorkflowSurfaceInspector';

const render = (ui: ReactElement) =>
  renderBare(ui, { wrapper: queryClientWrapper(createTestQueryClient()) });

describe('WorkflowSurfaceInspector', () => {
  it('renders selected run loading before effects can start its first lookup', () => {
    const html = renderToString(
      <WorkflowSurfaceInspector
        pathname="/demo/FUDNEWS/automation/runs/run-1"
        searchParams={new URLSearchParams()}
        threadId={null}
      />,
    );

    expect(html).toContain('Loading workflow context…');
    expect(html).not.toContain('Execution Not Found');
    expect(html).not.toContain('Not running');
    expect(getService).not.toHaveBeenCalled();
    expect(service.getExecution).not.toHaveBeenCalled();
  });

  it('shows missing run context without invented status or approval controls', async () => {
    service.getExecution.mockRejectedValue({
      errors: [{ status: '404', detail: 'Execution not found' }],
    });
    render(
      <WorkflowSurfaceInspector
        pathname="/demo/FUDNEWS/automation/runs/missing-exec"
        searchParams={new URLSearchParams()}
        threadId={null}
      />,
    );

    expect(await screen.findByText('Execution Not Found')).toBeInTheDocument();
    expect(service.get).not.toHaveBeenCalled();
    expect(screen.queryByText('Not running')).not.toBeInTheDocument();
    expect(
      screen.queryByText('No approval is currently required.'),
    ).not.toBeInTheDocument();
  });

  it('preserves a missing workflow failure after successfully loading the run', async () => {
    service.get.mockRejectedValueOnce({
      errors: [{ status: '404', detail: 'Workflow not found' }],
    });
    render(
      <WorkflowSurfaceInspector
        pathname="/demo/FUDNEWS/automation/runs/run-1"
        searchParams={new URLSearchParams()}
        threadId={null}
      />,
    );

    expect(await screen.findByText('Workflow not found')).toBeInTheDocument();
    expect(screen.queryByText('Execution Not Found')).not.toBeInTheDocument();
  });

  it('keeps run permission errors visible in the inspector', async () => {
    service.getExecution.mockRejectedValue({
      errors: [{ status: '403', detail: 'Access denied' }],
    });
    render(
      <WorkflowSurfaceInspector
        pathname="/demo/FUDNEWS/automation/runs/denied-exec"
        searchParams={new URLSearchParams()}
        threadId={null}
      />,
    );

    expect(await screen.findByText('Access denied')).toBeInTheDocument();
    expect(screen.queryByText('Execution Not Found')).not.toBeInTheDocument();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    getService.mockResolvedValue(service);
    service.get.mockResolvedValue({
      id: 'workflow-1',
      createdAt: '2026-07-13T08:00:00.000Z',
      edgeStyle: 'bezier',
      edges: [],
      inputVariables: [
        {
          key: 'topic',
          label: 'Topic',
          required: true,
          type: 'text',
        },
      ],
      isScheduleEnabled: true,
      lifecycle: 'published',
      label: 'Launch brief',
      nodes: [],
      organizationId: 'organization-1',
      schedule: '0 9 * * *',
      timezone: 'Europe/Malta',
      updatedAt: '2026-07-13T08:00:00.000Z',
    });
    service.getExecution.mockResolvedValue({
      id: 'run-1',
      createdAt: '2026-07-13T08:00:00.000Z',
      inputValues: { topic: 'Product launch' },
      metadata: {
        agentScope: {
          contextVersion: 4,
          source: 'agent',
          threadId: 'thread-1',
        },
        pendingApproval: {
          nodeId: 'review-1',
          requestedAt: '2026-07-13T08:01:00.000Z',
        },
        source: 'conversation',
      },
      nodeResults: [],
      progress: 60,
      status: WorkflowExecutionStatus.RUNNING,
      trigger: 'agent',
      updatedAt: '2026-07-13T08:01:00.000Z',
      workflowId: 'workflow-1',
    });
    service.submitApproval.mockResolvedValue({ status: 'approved' });
    service.resumeExecution.mockResolvedValue({
      message: 'Partial execution started',
      runId: 'run-2',
      status: WorkflowExecutionStatus.PENDING,
    });
  });

  it('shows system run context without fetching its hidden definition', async () => {
    service.get.mockRejectedValue(new Error('Not found'));
    service.getExecution.mockResolvedValue({
      id: 'system-run',
      workflowId: 'hidden-workflow',
      workflow: { id: 'hidden-workflow', label: 'Agent turn' },
      metadata: { isSystemAction: true, canonicalId: 'agent-turn' },
      status: WorkflowExecutionStatus.FAILED,
      progress: 100,
      trigger: 'agent',
      nodeResults: [],
    });
    render(
      <WorkflowSurfaceInspector
        pathname="/acme/moonrise/automation/runs/system-run"
        searchParams={new URLSearchParams()}
        threadId={null}
      />,
    );
    expect(await screen.findByText('Agent turn')).toBeInTheDocument();
    expect(screen.getByText('100%')).toBeInTheDocument();
    expect(service.get).not.toHaveBeenCalled();
    expect(
      screen.queryByText('Failed to load workflow context'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Open workflow editor')).not.toBeInTheDocument();
    expect(screen.queryByText('Resume failed run')).not.toBeInTheDocument();
  });

  it('shows run context and submits scoped approvals', async () => {
    render(
      <WorkflowSurfaceInspector
        contextVersion={4}
        pathname="/acme/moonrise/automation/runs/run-1"
        searchParams={new URLSearchParams({ thread: 'thread-1' })}
        threadId="thread-1"
      />,
    );

    expect(await screen.findByText('Launch brief')).toBeInTheDocument();
    expect(screen.getByText('60%')).toBeInTheDocument();
    expect(screen.getByText('Provided for this run')).toBeInTheDocument();
    expect(screen.getByText('conversation')).toBeInTheDocument();
    expect(screen.getByText(metaLineText('v4 · agent'))).toBeInTheDocument();
    expect(
      screen.getByText('This run is waiting for approval'),
    ).toBeInTheDocument();
    expect(screen.getByText('Waiting for approval')).toBeInTheDocument();
    expect(screen.queryByText('Running')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open run' })).toBeInTheDocument();
    expect(
      screen.getByText(metaLineText(/Enabled · Every day at 9:00 AM/)),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));

    await waitFor(() => {
      expect(service.submitApproval).toHaveBeenCalledWith(
        'workflow-1',
        'run-1',
        'review-1',
        true,
        undefined,
        { expectedContextVersion: 4, threadId: 'thread-1' },
      );
    });
  });

  it('resumes failed runs through the canonical scoped route', async () => {
    service.getExecution.mockResolvedValueOnce({
      id: 'run-1',
      createdAt: '2026-07-13T08:00:00.000Z',
      metadata: { source: 'conversation' },
      nodeResults: [],
      progress: 100,
      status: WorkflowExecutionStatus.FAILED,
      trigger: 'agent',
      updatedAt: '2026-07-13T08:01:00.000Z',
      workflowId: 'workflow-1',
    });

    render(
      <WorkflowSurfaceInspector
        contextVersion={4}
        pathname="/acme/moonrise/automation/runs/run-1"
        searchParams={new URLSearchParams({ thread: 'thread-1' })}
        threadId="thread-1"
      />,
    );

    fireEvent.click(
      await screen.findByRole('button', { name: 'Resume failed run' }),
    );

    await waitFor(() => {
      expect(service.resumeExecution).toHaveBeenCalledWith(
        'workflow-1',
        'run-1',
        { expectedContextVersion: 4, threadId: 'thread-1' },
      );
      expect(router.push).toHaveBeenCalledWith(
        '/acme/moonrise/automation/runs/run-2?thread=thread-1',
      );
    });
  });
});
