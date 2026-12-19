import {
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import type { ScheduledConversation } from '@genfeedai/services/automation/scheduled-conversations.service';
import { describe, expect, it } from 'vitest';
import type { BuildRunCalendarItemsInput } from '@/features/automation/props/run-calendar.props';
import type { ScheduledItem } from '@/features/automation/props/scheduled.props';
import { buildRunCalendarItems } from './run-calendar-items';

function run(overrides: Partial<IWorkflowExecution> = {}): IWorkflowExecution {
  return {
    createdAt: '2026-12-16T09:41:00.000Z',
    id: 'run-1',
    inputValues: {},
    nodeResults: [],
    organizationId: 'org-1',
    progress: 100,
    status: WorkflowExecutionStatus.COMPLETED,
    trigger: WorkflowExecutionTrigger.MANUAL,
    updatedAt: '2026-12-16T09:42:00.000Z',
    userId: 'user-1',
    workflow: { id: 'workflow-1', label: 'Podcast clips' },
    workflowId: 'workflow-1',
    ...overrides,
  };
}

function schedule(overrides: Partial<ScheduledItem> = {}): ScheduledItem {
  return {
    cadence: { cron: '0 9 * * *', kind: 'cron' },
    id: 'schedule-1',
    kind: 'workflow',
    lastRunAt: null,
    name: 'Morning post',
    nextRunAt: '2026-12-20T09:00:00.000Z',
    status: 'active',
    timezone: 'UTC',
    ...overrides,
  };
}

function build(overrides: Partial<BuildRunCalendarItemsInput> = {}) {
  return buildRunCalendarItems({
    conversations: [],
    executions: [],
    labels: {
      aggregate: (state, count) => `${count} ${state}`,
      cadence: () => 'Often',
      state: (state) => state,
    },
    now: new Date('2026-12-16T12:00:00.000Z'),
    range: {
      from: new Date('2026-12-14T00:00:00.000Z'),
      to: new Date('2026-12-21T00:00:00.000Z'),
    },
    schedules: [],
    timezone: 'UTC',
    view: 'week',
    ...overrides,
  });
}

describe('buildRunCalendarItems', () => {
  it('places past runs when they were created, with their outcome', () => {
    const items = build({
      executions: [
        run(),
        run({ id: 'run-2', status: WorkflowExecutionStatus.FAILED }),
        run({ id: 'run-3', status: WorkflowExecutionStatus.PENDING }),
      ],
    });

    expect(items[0]).toMatchObject({
      scheduledDate: '2026-12-16T09:41:00.000Z',
      target: { kind: 'run', runId: 'run-1' },
      title: 'Podcast clips',
    });
    expect(items.map(({ status }) => status)).toEqual([
      'completed',
      'failed',
      'running',
    ]);
  });

  it('tells a run that waits for approval from one that is working', () => {
    const metadata = { pendingApproval: { nodeId: 'finalCheck' } };
    const items = build({
      executions: [
        run({ metadata, status: WorkflowExecutionStatus.RUNNING }),
        run({
          id: 'run-2',
          metadata,
          status: WorkflowExecutionStatus.CANCELLED,
        }),
        run({ id: 'run-3', status: WorkflowExecutionStatus.RUNNING }),
      ],
    });

    expect(items.map(({ status }) => status)).toEqual([
      'waiting',
      'cancelled',
      'running',
    ]);
  });

  it('shows every recurrence still to come, and none in the past', () => {
    const items = build({ schedules: [schedule()] });

    expect(items.map(({ scheduledDate }) => scheduledDate)).toEqual([
      '2026-12-17T09:00:00.000Z',
      '2026-12-18T09:00:00.000Z',
      '2026-12-19T09:00:00.000Z',
      '2026-12-20T09:00:00.000Z',
    ]);
    expect(items.every(({ status }) => status === 'upcoming')).toBe(true);
  });

  it('keeps the local time of a schedule across a clock change', () => {
    const items = build({
      now: new Date('2027-03-27T00:00:00.000Z'),
      range: {
        from: new Date('2027-03-26T23:00:00.000Z'),
        to: new Date('2027-03-29T22:00:00.000Z'),
      },
      schedules: [schedule({ timezone: 'Europe/Paris' })],
      timezone: 'Europe/Paris',
    });

    expect(items.map(({ scheduledDate }) => scheduledDate)).toEqual([
      '2027-03-27T08:00:00.000Z',
      '2027-03-28T07:00:00.000Z',
      '2027-03-29T07:00:00.000Z',
    ]);
  });

  it('covers the range where the clock skips midnight', () => {
    // Cairo moves from 00:00 to 01:00 on 30 April 2027.
    const items = build({
      now: new Date('2027-04-28T12:00:00.000Z'),
      range: {
        from: new Date('2027-04-28T22:00:00.000Z'),
        to: new Date('2027-05-02T21:00:00.000Z'),
      },
      schedules: [schedule({ timezone: 'Africa/Cairo' })],
      timezone: 'Africa/Cairo',
    });

    expect(items.map(({ scheduledDate }) => scheduledDate)).toEqual([
      '2027-04-29T07:00:00.000Z',
      '2027-04-30T06:00:00.000Z',
      '2027-05-01T06:00:00.000Z',
      '2027-05-02T06:00:00.000Z',
    ]);
  });

  it('shows nothing upcoming for a paused schedule', () => {
    expect(build({ schedules: [schedule({ status: 'paused' })] })).toEqual([]);
  });

  it('collapses a frequent schedule to one item a day that says its cadence', () => {
    const items = build({
      schedules: [schedule({ cadence: { cron: '0 * * * *', kind: 'cron' } })],
    });

    expect(
      items.map(({ scheduledDate, title }) => [scheduledDate, title]),
    ).toEqual([
      ['2026-12-16T12:00:00.000Z', 'Morning post · Often'],
      ['2026-12-17T00:00:00.000Z', 'Morning post · Often'],
      ['2026-12-18T00:00:00.000Z', 'Morning post · Often'],
      ['2026-12-19T00:00:00.000Z', 'Morning post · Often'],
      ['2026-12-20T00:00:00.000Z', 'Morning post · Often'],
    ]);
  });

  it('steps an agent from its next run, and shows an overdue one as due now', () => {
    const agent = schedule({
      cadence: { frequency: 'daily', kind: 'frequency' },
      kind: 'agent',
      nextRunAt: '2026-12-18T15:00:00.000Z',
    });

    expect(
      build({ schedules: [agent] }).map(({ scheduledDate }) => scheduledDate),
    ).toEqual([
      '2026-12-18T15:00:00.000Z',
      '2026-12-19T15:00:00.000Z',
      '2026-12-20T15:00:00.000Z',
    ]);
    expect(
      build({
        schedules: [{ ...agent, nextRunAt: '2026-12-16T08:00:00.000Z' }],
      })[0]?.scheduledDate,
    ).toBe('2026-12-16T12:00:00.000Z');
    expect(build({ schedules: [{ ...agent, nextRunAt: null }] })).toEqual([]);
  });

  it('shows the last run of a scheduled conversation with its outcome', () => {
    const conversation = schedule({
      id: 'conversation-1',
      kind: 'conversation',
      lastRunAt: '2026-12-15T09:00:00.000Z',
      status: 'paused',
      threadId: 'thread-1',
    });

    expect(
      build({
        conversations: [
          {
            id: 'conversation-1',
            lastStatus: 'failed',
          } as ScheduledConversation,
        ],
        schedules: [conversation],
      }),
    ).toMatchObject([
      {
        scheduledDate: '2026-12-15T09:00:00.000Z',
        status: 'failed',
        target: { kind: 'thread' },
      },
    ]);
  });

  it('counts a crowded month day by state, by the day in the calendar timezone', () => {
    const items = build({
      executions: [
        // 00:30 on the 16th in Paris.
        run({ createdAt: '2026-12-15T23:30:00.000Z', id: 'late' }),
        ...Array.from({ length: 4 }, (_, index) => run({ id: `run-${index}` })),
        run({ id: 'failed', status: WorkflowExecutionStatus.FAILED }),
        run({ createdAt: '2026-12-15T12:00:00.000Z', id: 'quiet-day' }),
      ],
      timezone: 'Europe/Paris',
      view: 'month',
    });

    expect(items.map(({ target, title }) => [title, target])).toEqual([
      ['Podcast clips', { kind: 'run', runId: 'quiet-day' }],
      ['1 failed', { date: '2026-12-16', kind: 'day' }],
      ['5 completed', { date: '2026-12-16', kind: 'day' }],
    ]);
  });

  it('says the state in the day view, which shows titles only', () => {
    expect(
      build({
        executions: [run({ status: WorkflowExecutionStatus.FAILED })],
        view: 'day',
      })[0]?.title,
    ).toBe('Podcast clips · failed');
  });
});
