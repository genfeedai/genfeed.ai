import type { AgentStrategy } from '@services/automation/agent-strategies.service';
import type { ScheduledConversation } from '@services/automation/scheduled-conversations.service';
import { describe, expect, it } from 'vitest';
import type { ScheduledItem } from '@/features/automation/props/scheduled.props';
import type { WorkflowSummary } from '@/features/workflows/services/workflow-api.types';
import {
  buildScheduledItems,
  filterScheduledItems,
  formatScheduledTime,
  toAgentScheduledItem,
  toConversationScheduledItem,
  toWorkflowScheduledItem,
} from './scheduled-items';

function workflow(overrides: Partial<WorkflowSummary> = {}): WorkflowSummary {
  return {
    createdAt: '2026-11-01T00:00:00.000Z',
    id: 'wf-1',
    isScheduleEnabled: true,
    label: 'Clip to Reel',
    lastExecutedAt: '2026-12-06T12:00:00.000Z',
    lifecycle: 'published',
    nextRunAt: '2026-12-07T12:00:00.000Z',
    nodeCount: 3,
    schedule: '0 12 * * *',
    timezone: 'Europe/Paris',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  } as WorkflowSummary;
}

function conversation(
  overrides: Partial<ScheduledConversation> = {},
): ScheduledConversation {
  return {
    agentType: 'general',
    brandId: 'brand-1',
    id: 'conv-1',
    isEnabled: true,
    label: 'Weekly content plan',
    lastRunAt: '2026-12-06T17:00:00.000Z',
    lastStatus: 'completed',
    nextRunAt: '2026-12-13T17:00:00.000Z',
    prompt: "Plan this week's content",
    schedule: '0 18 * * 0',
    threadId: 'thread-1',
    timezone: 'Europe/Paris',
    ...overrides,
  } as ScheduledConversation;
}

function agent(overrides: Partial<AgentStrategy> = {}): AgentStrategy {
  return {
    consecutiveFailures: 0,
    id: 'agent-1',
    isActive: true,
    label: 'Trend scanner',
    lastRunAt: '2026-12-06T09:00:00.000Z',
    nextRunAt: '2026-12-07T09:00:00.000Z',
    runFrequency: 'daily',
    timezone: 'Europe/Paris',
    ...overrides,
  } as AgentStrategy;
}

describe('toWorkflowScheduledItem', () => {
  it('maps an enabled schedule to an active item with its cron and next run', () => {
    expect(toWorkflowScheduledItem(workflow())).toEqual({
      cadence: { cron: '0 12 * * *', kind: 'cron' },
      id: 'wf-1',
      kind: 'workflow',
      lastRunAt: '2026-12-06T12:00:00.000Z',
      name: 'Clip to Reel',
      nextRunAt: '2026-12-07T12:00:00.000Z',
      status: 'active',
      timezone: 'Europe/Paris',
    });
  });

  it('reads a switched-off schedule as paused with no next run', () => {
    expect(
      toWorkflowScheduledItem(workflow({ isScheduleEnabled: false })),
    ).toMatchObject({ nextRunAt: null, status: 'paused' });
  });

  it('reads an agent waiting for credits as paused, and keeps its next run', () => {
    expect(
      toAgentScheduledItem(agent({ pauseReason: 'insufficient_credits' })),
    ).toMatchObject({
      nextRunAt: '2026-12-07T09:00:00.000Z',
      status: 'paused',
    });
  });

  it('skips a workflow with no cron, and falls back to UTC without a timezone', () => {
    expect(toWorkflowScheduledItem(workflow({ schedule: '  ' }))).toBeNull();
    expect(
      toWorkflowScheduledItem(workflow({ schedule: undefined })),
    ).toBeNull();
    expect(
      toWorkflowScheduledItem(workflow({ timezone: undefined })),
    ).toMatchObject({ timezone: 'UTC' });
  });
});

describe('toAgentScheduledItem', () => {
  it('maps a healthy agent to an active item on its run frequency', () => {
    expect(toAgentScheduledItem(agent())).toMatchObject({
      cadence: { frequency: 'daily', kind: 'frequency' },
      kind: 'agent',
      nextRunAt: '2026-12-07T09:00:00.000Z',
      status: 'active',
    });
  });

  it('reads any failed run since the last success as failed', () => {
    expect(toAgentScheduledItem(agent({ consecutiveFailures: 2 })).status).toBe(
      'failed',
    );
  });

  it('reads a paused agent as paused, even after failures, with no next run', () => {
    expect(
      toAgentScheduledItem(agent({ consecutiveFailures: 3, isActive: false })),
    ).toMatchObject({ nextRunAt: null, status: 'paused' });
  });
});

describe('toAgentScheduledItem next run', () => {
  const nextRunAt = '2026-12-20T09:00:00.000Z';

  it('keeps the next run of an agent the scheduler will start', () => {
    expect(
      toAgentScheduledItem(agent({ consecutiveFailures: 4, nextRunAt }))
        .nextRunAt,
    ).toBe(nextRunAt);
  });

  it.each([
    { consecutiveFailures: 5 },
    { requiresManualReactivation: true },
    { isActive: false },
  ])('promises no next run when the scheduler skips the agent: %o', (state) => {
    expect(
      toAgentScheduledItem(agent({ nextRunAt, ...state })).nextRunAt,
    ).toBeNull();
  });
});

describe('toConversationScheduledItem', () => {
  it('maps a healthy conversation to an active item on its cron with its thread', () => {
    expect(toConversationScheduledItem(conversation())).toEqual({
      cadence: { cron: '0 18 * * 0', kind: 'cron' },
      id: 'conv-1',
      kind: 'conversation',
      lastRunAt: '2026-12-06T17:00:00.000Z',
      name: 'Weekly content plan',
      nextRunAt: '2026-12-13T17:00:00.000Z',
      status: 'active',
      threadId: 'thread-1',
      timezone: 'Europe/Paris',
    });
  });

  it('reads a failed last run as failed', () => {
    expect(
      toConversationScheduledItem(conversation({ lastStatus: 'failed' }))
        .status,
    ).toBe('failed');
  });

  it('reads a paused conversation as paused with no next run, even after a failure', () => {
    const item = toConversationScheduledItem(
      conversation({ isEnabled: false, lastStatus: 'failed' }),
    );

    expect(item.status).toBe('paused');
    expect(item.nextRunAt).toBeNull();
  });

  it('has no thread before the first run', () => {
    expect(
      toConversationScheduledItem(
        conversation({ lastRunAt: null, threadId: null }),
      ).threadId,
    ).toBeNull();
  });
});

describe('buildScheduledItems', () => {
  it('merges every kind, soonest next run first and paused last', () => {
    const items = buildScheduledItems({
      conversations: [
        conversation({
          id: 'c-mid',
          nextRunAt: '2026-12-08T08:00:00.000Z',
        }),
      ],
      strategies: [
        agent({
          id: 'a-late',
          label: 'Late',
          nextRunAt: '2026-12-09T09:00:00.000Z',
        }),
        agent({ id: 'a-paused', isActive: false, label: 'Paused agent' }),
      ],
      workflows: [
        workflow({
          id: 'w-soon',
          label: 'Soon',
          nextRunAt: '2026-12-07T08:00:00.000Z',
        }),
        workflow({ id: 'w-none', schedule: undefined }),
      ],
    });

    expect(items.map((item) => item.id)).toEqual([
      'w-soon',
      'c-mid',
      'a-late',
      'a-paused',
    ]);
  });
});

describe('filterScheduledItems', () => {
  const items: ScheduledItem[] = buildScheduledItems({
    conversations: [],
    strategies: [
      agent({ consecutiveFailures: 1, id: 'a-1', label: 'Reply to comments' }),
    ],
    workflows: [
      workflow({ id: 'w-1', label: 'Clip to Reel' }),
      workflow({
        id: 'w-2',
        isScheduleEnabled: false,
        label: 'Newsletter draft',
      }),
    ],
  });
  const none = { kinds: [], query: '', statuses: [] };

  it('returns everything when nothing is selected', () => {
    expect(filterScheduledItems(items, none)).toHaveLength(3);
  });

  it('narrows by type, status and name together', () => {
    expect(
      filterScheduledItems(items, { ...none, kinds: ['workflow'] }).map(
        (i) => i.id,
      ),
    ).toEqual(['w-1', 'w-2']);
    expect(
      filterScheduledItems(items, { ...none, statuses: ['paused', 'failed'] })
        .map((i) => i.id)
        .sort(),
    ).toEqual(['a-1', 'w-2']);
    expect(
      filterScheduledItems(items, { ...none, query: ' reel ' }).map(
        (i) => i.id,
      ),
    ).toEqual(['w-1']);
    expect(
      filterScheduledItems(items, {
        kinds: ['agent'],
        query: 'clip',
        statuses: [],
      }),
    ).toEqual([]);
  });
});

describe('formatScheduledTime', () => {
  it('formats in the schedule timezone and names it', () => {
    const noonUtc = '2026-12-07T12:00:00.000Z';
    expect(formatScheduledTime(noonUtc, 'Europe/Paris')).toBe(
      'Mon, Dec 7, 1:00 PM GMT+1',
    );
    expect(formatScheduledTime(noonUtc, 'America/Los_Angeles')).toBe(
      'Mon, Dec 7, 4:00 AM PST',
    );
  });

  it('falls back to UTC for an unknown timezone and returns null for no date', () => {
    expect(formatScheduledTime('2026-12-07T12:00:00.000Z', 'Not/AZone')).toBe(
      'Mon, Dec 7, 12:00 PM UTC',
    );
    expect(formatScheduledTime(null, 'UTC')).toBeNull();
    expect(formatScheduledTime('nope', 'UTC')).toBeNull();
  });
});
