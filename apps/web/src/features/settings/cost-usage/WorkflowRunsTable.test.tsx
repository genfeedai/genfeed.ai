import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import type { ICostReportWorkflowRun } from '@genfeedai/contracts/interfaces/billing';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WorkflowRunsTable from '@/features/settings/cost-usage/WorkflowRunsTable';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const brands = vi.hoisted(() => ({
  list: [] as { id: string; slug: string }[],
  selected: undefined as { id: string; slug: string } | undefined,
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brands: brands.list, selectedBrand: brands.selected }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ orgSlug: 'acme' }),
}));

const RUN: ICostReportWorkflowRun = {
  brandId: 'brand-2',
  brandLabel: 'Second brand',
  canOpen: true,
  createdAt: '2026-12-27T13:02:00.000Z',
  creditState: 'final',
  credits: 296,
  id: 'cmrun-internal-id',
  isAwaitingApproval: false,
  startedBy: 'schedule',
  startedByName: null,
  status: WorkflowExecutionStatus.COMPLETED,
  workflowLabel: 'Weekly Reel from top post',
};

function renderRuns(
  runs: Partial<ICostReportWorkflowRun>[],
  props: Partial<Parameters<typeof WorkflowRunsTable>[0]> = {},
) {
  return render(
    <WorkflowRunsTable
      isBrandShown
      isLoading={false}
      onPageChange={vi.fn()}
      page={1}
      pageSize={25}
      runs={{
        docs: runs.map((run, index) => ({
          ...RUN,
          id: `${RUN.id}-${index}`,
          ...run,
        })),
        limit: 25,
        skip: 0,
        total: 312,
      }}
      {...props}
    />,
  );
}

const rowOf = (text: string) =>
  within(screen.getByText(text).closest('tr') as HTMLElement);
const creditsOf = (text: string) => rowOf(text).getAllByRole('cell').at(-1);

describe('WorkflowRunsTable', () => {
  beforeEach(() => {
    brands.list = [
      { id: 'brand-1', slug: 'first' },
      { id: 'brand-2', slug: 'second' },
    ];
    brands.selected = brands.list[0];
  });

  it('says what ran, where, who started it, how it went and what it cost', () => {
    const { container } = renderRuns([
      {},
      {
        startedBy: 'member',
        startedByName: 'Ada Lovelace',
        workflowLabel: 'Carousel',
      },
    ]);

    const reel = rowOf('Weekly Reel from top post');
    expect(
      reel.getByRole('cell', { name: 'Second brand' }),
    ).toBeInTheDocument();
    expect(reel.getByRole('cell', { name: 'Schedule' })).toBeInTheDocument();
    expect(reel.getByText('Completed')).toBeInTheDocument();
    expect(reel.getAllByRole('cell').at(-1)).toHaveTextContent(/^296 GEN$/);
    expect(
      rowOf('Carousel').getByRole('cell', { name: 'Ada Lovelace' }),
    ).toBeInTheDocument();
    expect(container).not.toHaveTextContent('cmrun-internal-id');
  });

  it('opens a run in its own brand, and a run without one in the current brand', () => {
    renderRuns([
      { id: 'run-a' },
      { brandId: null, brandLabel: null, id: 'run-b', workflowLabel: 'Batch' },
    ]);

    expect(
      screen.getByRole('link', { name: 'Weekly Reel from top post' }),
    ).toHaveAttribute('href', '/acme/second/automation/runs/run-a');
    expect(screen.getByRole('link', { name: 'Batch' })).toHaveAttribute(
      'href',
      '/acme/first/automation/runs/run-b',
    );
    expect(
      rowOf('Batch').getByRole('cell', { name: 'No brand' }),
    ).toBeInTheDocument();
  });

  it('does not link a run this person cannot open, or when there is no brand', () => {
    const { unmount } = renderRuns([{ canOpen: false }]);
    expect(
      screen.queryByRole('link', { name: 'Weekly Reel from top post' }),
    ).not.toBeInTheDocument();
    unmount();

    brands.list = [];
    brands.selected = undefined;
    renderRuns([{}]);
    expect(
      screen.queryByRole('link', { name: 'Weekly Reel from top post' }),
    ).not.toBeInTheDocument();
  });

  it('shows known credits, says when they are not final, and never turns a gap into zero', () => {
    renderRuns([
      { creditState: 'partial', credits: 89, workflowLabel: 'Partial' },
      { creditState: 'pending', credits: null, workflowLabel: 'Pending' },
      { creditState: 'unknown', credits: null, workflowLabel: 'Unknown' },
      { credits: 0, workflowLabel: 'Free' },
    ]);

    expect(creditsOf('Partial')).toHaveTextContent(/^89 GEN so far$/);
    expect(creditsOf('Pending')).toHaveTextContent(/^Not final yet$/);
    expect(creditsOf('Unknown')).toHaveTextContent(/^Not recorded$/);
    expect(creditsOf('Free')).toHaveTextContent(/^0 GEN$/);
  });

  it('names a run whose workflow has no name without showing its id', () => {
    renderRuns([{ workflowLabel: null }]);
    expect(screen.getByText('Workflow unavailable')).toBeInTheDocument();
  });

  it('leaves the brand column out on a brand page', () => {
    renderRuns([{}], { isBrandShown: false });
    expect(screen.queryByText(/Second brand/)).not.toBeInTheDocument();
  });

  it('shows the real total and asks for the next page', async () => {
    const onPageChange = vi.fn();
    renderRuns([{}], { onPageChange });

    expect(screen.getByText(/312/)).toBeInTheDocument();
    screen.getByRole('link', { name: /next page/i }).click();
    expect(onPageChange).toHaveBeenCalledWith(2);
  });
});
