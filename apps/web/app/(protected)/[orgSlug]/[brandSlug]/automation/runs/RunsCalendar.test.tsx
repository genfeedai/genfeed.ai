import '@testing-library/jest-dom/vitest';
import {
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  RunCalendarItem,
  RunCalendarView,
} from '@/features/automation/props/run-calendar.props';
import type { ScheduleEditDialogsProps } from '@/features/automation/props/schedule-edit-dialogs.props';
import type { ScheduledItem } from '@/features/automation/props/scheduled.props';
import type { ContentCalendarProps } from '@/props/components/calendar.props';
import RunsCalendar from './RunsCalendar';

const NOW = new Date('2026-12-16T12:00:00.000Z');

const mocks = vi.hoisted(() => ({
  onOpenDay: vi.fn(),
  push: vi.fn(),
  runs: {
    executions: [] as unknown[],
    isError: false,
    isLoading: false,
    isTruncated: false,
    refresh: vi.fn(),
  },
  scheduled: {
    conversations: [] as unknown[],
    error: null as Error | null,
    hasPartialError: false,
    isLoading: false,
    items: [] as unknown[],
    refresh: vi.fn(),
  },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ prefetch: vi.fn(), push: mocks.push }),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    selectedBrand: { agentConfig: { schedule: { timezone: 'UTC' } } },
  }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  isCollectionFetchReady: () => true,
  toBrandListParams: () => ({ brandId: 'brand-1' }),
  useCollectionScope: () => ({ brandId: 'brand-1', isReady: true }),
}));

vi.mock('@/hooks/utils/use-calendar-week-range/use-calendar-week-range', () => {
  const range = {
    end: new Date('2026-12-21T00:00:00.000Z'),
    start: new Date('2026-12-14T00:00:00.000Z'),
  };
  return { useCalendarWeekRange: () => [range, vi.fn()] };
});

vi.mock(
  '@/hooks/data/workflow-executions/use-workflow-execution-range',
  () => ({ useWorkflowExecutionRange: () => mocks.runs }),
);

vi.mock('../scheduled/use-scheduled-items', () => ({
  useScheduledItems: () => mocks.scheduled,
}));

vi.mock('@ui/layout/container/Container', () => ({
  default: ({
    children,
    right,
  }: {
    children?: ReactNode;
    right?: ReactNode;
  }) => (
    <main>
      {right}
      {children}
    </main>
  ),
}));

vi.mock(
  '@/features/posts/components/calendar/content-calendar/ContentCalendar',
  () => ({
    default: ({
      getEventBadge,
      items,
      onEventClick,
    }: ContentCalendarProps<RunCalendarItem>) => (
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <button onClick={() => onEventClick(item)} type="button">
              {[item.title, getEventBadge?.(item)?.label]
                .filter(Boolean)
                .join(' · ')}
            </button>
          </li>
        ))}
      </ul>
    ),
  }),
);

vi.mock('@/features/automation/components/ScheduleEditDialogs', () => ({
  ScheduleEditDialogs: ({ editing }: ScheduleEditDialogsProps) =>
    editing ? <div role="dialog">{`${editing.kind} ${editing.id}`}</div> : null,
}));

function run(overrides: Partial<IWorkflowExecution> = {}): IWorkflowExecution {
  return {
    createdAt: '2026-12-15T09:41:00.000Z',
    id: 'run-1',
    inputValues: {},
    nodeResults: [],
    organizationId: 'org-1',
    progress: 100,
    status: WorkflowExecutionStatus.COMPLETED,
    trigger: WorkflowExecutionTrigger.MANUAL,
    updatedAt: '2026-12-15T09:42:00.000Z',
    userId: 'user-1',
    workflow: { id: 'workflow-1', label: 'Podcast clips' },
    workflowId: 'workflow-1',
    ...overrides,
  };
}

function schedule(overrides: Partial<ScheduledItem> = {}): ScheduledItem {
  return {
    cadence: { cron: '0 9 18 12 *', kind: 'cron' },
    id: 'schedule-1',
    kind: 'workflow',
    lastRunAt: null,
    name: 'Morning post',
    nextRunAt: '2026-12-18T09:00:00.000Z',
    status: 'active',
    timezone: 'UTC',
    ...overrides,
  };
}

const renderCalendar = (view: RunCalendarView = 'week') =>
  render(
    <RunsCalendar
      controls={<div>Page controls</div>}
      onOpenDay={mocks.onOpenDay}
      view={view}
    />,
  );

describe('RunsCalendar', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    mocks.onOpenDay.mockReset();
    mocks.push.mockReset();
    Object.assign(mocks.runs, {
      executions: [],
      isError: false,
      isTruncated: false,
    });
    Object.assign(mocks.scheduled, {
      error: null,
      hasPartialError: false,
      items: [],
    });
    return () => vi.useRealTimers();
  });

  it('tells past, failed and upcoming runs apart', () => {
    mocks.runs.executions = [
      run(),
      run({ id: 'run-2', status: WorkflowExecutionStatus.FAILED }),
    ];
    mocks.scheduled.items = [schedule()];
    renderCalendar();

    expect(
      screen.getAllByRole('listitem').map((item) => item.textContent),
    ).toEqual(
      expect.arrayContaining([
        'Podcast clips',
        'Podcast clips · Failed',
        'Morning post · Upcoming',
      ]),
    );
  });

  it('says when a run waits for approval', () => {
    mocks.runs.executions = [
      run({
        metadata: { pendingApproval: { nodeId: 'finalCheck' } },
        status: WorkflowExecutionStatus.RUNNING,
      }),
    ];
    renderCalendar();

    expect(
      screen.getByRole('button', {
        name: 'Podcast clips · Waiting for approval',
      }),
    ).toBeVisible();
  });

  it('opens the run page from a past run', () => {
    mocks.runs.executions = [run()];
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: 'Podcast clips' }));

    expect(mocks.push.mock.calls).toEqual([
      ['/acme/moonrise/automation/runs/run-1'],
    ]);
  });

  it('opens the schedule from an upcoming run', () => {
    mocks.scheduled.items = [schedule()];
    renderCalendar();
    fireEvent.click(screen.getByRole('button', { name: /Morning post/ }));

    expect(screen.getByRole('dialog')).toHaveTextContent('workflow schedule-1');
  });

  it('counts paused schedules and links to them', () => {
    mocks.scheduled.items = [schedule({ status: 'paused' })];
    renderCalendar();

    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Show paused' })).toHaveAttribute(
      'href',
      '/acme/moonrise/automation/runs?view=schedules&status=paused',
    );
  });

  it('says what is missing instead of showing a calendar that looks complete', () => {
    mocks.runs.isTruncated = true;
    mocks.scheduled.hasPartialError = true;
    renderCalendar();

    expect(screen.getByText(/too many runs/)).toBeInTheDocument();
    expect(screen.getByText(/could not be loaded/)).toBeInTheDocument();
  });

  it('keeps the schedules on screen when the runs fail to load', () => {
    mocks.runs.isError = true;
    mocks.scheduled.items = [schedule()];
    renderCalendar();

    expect(screen.getByText('Runs could not be loaded.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Morning post/ })).toBeVisible();
  });
});
