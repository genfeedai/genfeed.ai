import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduledItem } from '@/features/automation/props/scheduled.props';
import ScheduledInspector from './ScheduledInspector';

const mocks = vi.hoisted(() => ({
  listExecutions: vi.fn(),
  onEditConversation: vi.fn(),
  onEditWorkflowSchedule: vi.fn(),
  onRunNow: vi.fn(),
  onToggle: vi.fn(),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    href: (path: string) => `/acme/demo${path}`,
    orgHref: (path: string) => `/acme${path}`,
  }),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    listExecutions: mocks.listExecutions,
  }),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

const WORKFLOW: ScheduledItem = {
  cadence: { cron: '0 12 * * *', kind: 'cron' },
  id: 'wf-1',
  kind: 'workflow',
  lastRunAt: '2026-12-06T12:00:00.000Z',
  name: 'Clip to Reel',
  nextRunAt: '2026-12-07T12:00:00.000Z',
  status: 'active',
  timezone: 'UTC',
};

function renderInspector(item: ScheduledItem) {
  return render(
    <ScheduledInspector
      item={item}
      onEditConversation={mocks.onEditConversation}
      onEditWorkflowSchedule={mocks.onEditWorkflowSchedule}
      onRunNow={mocks.onRunNow}
      onToggle={mocks.onToggle}
    />,
    { wrapper: queryClientWrapper(createTestQueryClient()) },
  );
}

async function chooseAction(name: string) {
  await userEvent.click(screen.getByRole('button', { name: /more/i }));
  await userEvent.click(await screen.findByRole('menuitem', { name }));
}

describe('ScheduledInspector', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listExecutions.mockImplementation(
      async (query: { strategyId?: string; workflowId?: string }) =>
        [
          { id: 'run-9', startedBy: 'wf-1' },
          { id: 'run-7', startedBy: 'agent-1' },
        ]
          .filter(
            (run) =>
              run.startedBy === query.workflowId ||
              run.startedBy === query.strategyId,
          )
          .map(({ id }) => ({
            createdAt: '2026-12-06T12:00:00.000Z',
            id,
            status: 'FAILED',
          })),
    );
  });

  it('shows when a schedule runs, next runs, and links its recent runs', async () => {
    renderInspector(WORKFLOW);

    expect(screen.getByText(/Every day at noon/)).toBeInTheDocument();
    expect(screen.getByText('Mon, Dec 7, 12:00 PM UTC')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /Failed/ })).toHaveAttribute(
      'href',
      '/acme/demo/automation/runs/run-9',
    );
  });

  it('says when a recent run waits for approval', async () => {
    mocks.listExecutions.mockResolvedValue([
      {
        createdAt: '2026-12-06T12:00:00.000Z',
        id: 'run-9',
        metadata: { pendingApproval: { nodeId: 'finalCheck' } },
        status: 'RUNNING',
      },
    ]);
    renderInspector(WORKFLOW);

    expect(
      await screen.findByRole('link', { name: /Waiting for approval/ }),
    ).toBeInTheDocument();
  });

  it('runs, pauses and edits the schedule', async () => {
    renderInspector(WORKFLOW);

    await userEvent.click(screen.getByRole('button', { name: 'Run now' }));
    expect(mocks.onRunNow).toHaveBeenCalledWith(WORKFLOW);
    await chooseAction('Pause');
    expect(mocks.onToggle).toHaveBeenCalledWith(WORKFLOW);
    await chooseAction('Edit schedule');
    expect(mocks.onEditWorkflowSchedule).toHaveBeenCalledWith('wf-1');
  });

  it('reads the runs of an agent schedule by its strategy', async () => {
    renderInspector({
      ...WORKFLOW,
      cadence: { frequency: 'twice_daily', kind: 'frequency' },
      id: 'agent-1',
      kind: 'agent',
    });

    expect(await screen.findByRole('link', { name: /Failed/ })).toHaveAttribute(
      'href',
      '/acme/demo/automation/runs/run-7',
    );
  });

  it('does not claim a run list for a conversation, whose runs are threads', () => {
    renderInspector({ ...WORKFLOW, kind: 'conversation', threadId: 't-1' });

    expect(screen.queryByRole('link', { name: /Failed/ })).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(mocks.listExecutions).not.toHaveBeenCalled();
  });
});
