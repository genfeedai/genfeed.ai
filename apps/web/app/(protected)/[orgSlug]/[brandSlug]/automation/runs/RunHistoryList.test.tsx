import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { EMPTY_PAGE_TOTALS } from '@genfeedai/contracts/constants';
import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import RunHistoryList from './RunHistoryList';

interface MockTableProps {
  density?: string;
  hideHeader?: boolean;
  renderRowActions?: (item: IWorkflowExecution) => React.ReactNode;
  columns: Array<{
    key: string;
    render?: (item: IWorkflowExecution) => React.ReactNode;
  }>;
  getRowLink?: (item: IWorkflowExecution) => {
    href: string;
    label: string;
  };
  items: IWorkflowExecution[];
  rowSidebar?: {
    getTitle: (item: IWorkflowExecution) => string;
    kind: string;
    render: (item: IWorkflowExecution) => React.ReactNode;
  };
}

const tableProps = vi.hoisted(() => ({
  current: undefined as MockTableProps | undefined,
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

vi.mock('@/hooks/media/use-ingredients-by-id', () => ({
  useIngredientsById: () => new Map(),
}));

vi.mock('@/features/workflows/components/run-inspector/RunInspector', () => ({
  default: ({ label, runId }: { label: string; runId: string }) => (
    <p>{`Panel for ${label} (${runId})`}</p>
  ),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/demo${path}` }),
}));

vi.mock('@ui/navigation/pagination/auto-pagination/AutoPagination', () => ({
  default: ({
    totals,
  }: {
    totals?: { totalDocs: number; totalPages: number };
  }) => (
    <nav
      aria-label="pagination"
      data-total-docs={totals?.totalDocs}
      data-total-pages={totals?.totalPages}
    />
  ),
}));

vi.mock('@ui/display/table/Table', () => ({
  default: (props: MockTableProps) => {
    tableProps.current = props;
    const labelColumn = props.columns.find((column) => column.key === 'label');
    return (
      <div data-testid="runs-table">
        {props.items.map((item) => (
          <div key={item.id}>{labelColumn?.render?.(item)}</div>
        ))}
      </div>
    );
  },
}));

function makeExecutions(count: number): IWorkflowExecution[] {
  return Array.from({ length: count }, (_, index) => ({
    createdAt: '2026-10-01T10:00:00.000Z',
    id: `exec-${index}`,
    status: 'COMPLETED',
    workflow: { label: `Workflow ${index}` },
  })) as unknown as IWorkflowExecution[];
}

const execution = {
  createdAt: '2026-09-01T10:00:00.000Z',
  durationMs: 4200,
  error: 'Invalid `prisma.metadata.update()` invocation',
  failureReason: 'DATA_SAVE_FAILED',
  failedNodeId: 'node-3',
  id: 'run-1',
  status: WorkflowExecutionStatus.FAILED,
  workflow: { id: 'wf-1', label: 'Weekly recap' },
  workflowId: 'wf-1',
} as unknown as IWorkflowExecution;

describe('RunHistoryList', () => {
  it('renders every row it is given without slicing client-side', () => {
    render(
      <RunHistoryList
        executions={makeExecutions(25)}
        pageTotals={{ totalDocs: 61, totalPages: 5 }}
        isLoading={false}
        isPaginated
      />,
    );

    expect(screen.getByText('Workflow 24')).toBeInTheDocument();
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveAttribute('data-total-docs', '61');
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toHaveAttribute('data-total-pages', '5');
    expect(
      screen.getByRole('navigation', { name: 'pagination' }),
    ).toBeVisible();
  });

  it('omits pagination unless the list is server-paged', () => {
    render(
      <RunHistoryList
        pageTotals={EMPTY_PAGE_TOTALS}
        executions={makeExecutions(3)}
        isLoading={false}
      />,
    );

    expect(screen.queryByRole('navigation', { name: 'pagination' })).toBeNull();
  });

  it('links the run name to its page and opens the run in the sidebar', () => {
    render(
      <RunHistoryList
        pageTotals={EMPTY_PAGE_TOTALS}
        executions={[execution]}
        isLoading={false}
      />,
    );

    const { getRowLink, rowSidebar } = tableProps.current ?? {};
    expect(getRowLink?.(execution)).toEqual({
      href: '/acme/demo/automation/runs/run-1',
      label: 'Weekly recap',
    });
    expect(rowSidebar?.kind).toBe('run');
    expect(rowSidebar?.getTitle(execution)).toBe('Weekly recap');

    render(<div>{rowSidebar?.render(execution)}</div>);
    expect(screen.getByText('Panel for Weekly recap (run-1)')).toBeVisible();
  });

  it('shows when the run was created, the value the column sorts by', () => {
    vi.useFakeTimers({ now: new Date('2026-09-04T10:00:00.000Z') });
    const late = { ...execution, completedAt: '2026-09-04T09:00:00.000Z' };
    render(
      <RunHistoryList
        pageTotals={EMPTY_PAGE_TOTALS}
        executions={[late]}
        isLoading={false}
      />,
    );
    const column = tableProps.current?.columns.find(
      ({ key }) => key === 'createdAt',
    );
    const started = column?.render?.(late);
    vi.useRealTimers();

    expect(started).toBe('3d ago');
  });

  it.each([
    [WorkflowExecutionStatus.RUNNING, 'Waiting for approval'],
    [WorkflowExecutionStatus.CANCELLED, 'Cancelled'],
  ])('labels a %s run that carries a question "%s"', (status, label) => {
    const asked = {
      ...execution,
      metadata: { pendingApproval: { nodeId: 'finalCheck' } },
      status,
    };
    render(
      <RunHistoryList
        pageTotals={EMPTY_PAGE_TOTALS}
        executions={[asked]}
        isLoading={false}
      />,
    );
    const column = tableProps.current?.columns.find(
      ({ key }) => key === 'status',
    );

    render(<div data-testid="status">{column?.render?.(asked)}</div>);
    expect(screen.getByTestId('status')).toHaveTextContent(label);
  });

  it('opens the run from anywhere on a compact row and cancels only a run in progress', async () => {
    const onCancel = vi.fn();
    const running = {
      ...execution,
      id: 'run-2',
      status: WorkflowExecutionStatus.RUNNING,
    };
    render(
      <RunHistoryList
        executions={[running, execution]}
        isCompact
        isLoading={false}
        onCancel={onCancel}
      />,
    );
    const table = tableProps.current;

    expect(table?.columns.map(({ key }) => key)).toEqual(['label', 'status']);
    expect(table?.hideHeader).toBe(true);
    // The table's compact density is at least 56rem wide, so in a side panel it
    // pushes the status out of sight.
    expect(table?.density).not.toBe('compact');
    // Without a side panel the table makes the whole row the link.
    expect(table?.rowSidebar).toBeUndefined();
    expect(table?.getRowLink?.(running).href).toBe(
      '/acme/demo/automation/runs/run-2',
    );
    expect(table?.renderRowActions?.(execution)).toBeNull();
    render(<div>{table?.renderRowActions?.(running)}</div>);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel.mock.calls).toEqual([['run-2']]);
  });
});
