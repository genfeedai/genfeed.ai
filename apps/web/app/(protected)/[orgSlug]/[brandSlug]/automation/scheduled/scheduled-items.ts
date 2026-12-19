import type { AgentStrategy } from '@genfeedai/services/automation/agent-strategies.service';
import type { ScheduledConversation } from '@genfeedai/services/automation/scheduled-conversations.service';
import type {
  ScheduledFilters,
  ScheduledItem,
  ScheduledKind,
  ScheduledStatus,
} from '@/features/automation/props/scheduled.props';
import type { WorkflowSummary } from '@/features/workflows/services/workflow-api.types';
import { isPausedForLowCredits } from '../agents/agent-credit-pause';

export const SCHEDULED_KINDS: readonly ScheduledKind[] = [
  'conversation',
  'agent',
  'workflow',
];
export const SCHEDULED_STATUSES: readonly ScheduledStatus[] = [
  'active',
  'paused',
  'failed',
];

const DEFAULT_TIMEZONE = 'UTC';

/** A workflow with a stored cron; paused when its schedule is switched off. */
export function toWorkflowScheduledItem(
  workflow: WorkflowSummary,
): ScheduledItem | null {
  const cron = workflow.schedule?.trim();
  if (!cron) {
    return null;
  }

  const isEnabled = workflow.isScheduleEnabled === true;

  return {
    cadence: { cron, kind: 'cron' },
    id: workflow.id,
    kind: 'workflow',
    lastRunAt: workflow.lastExecutedAt ?? null,
    name: workflow.label,
    nextRunAt: isEnabled ? (workflow.nextRunAt ?? null) : null,
    status: isEnabled ? 'active' : 'paused',
    timezone: workflow.timezone?.trim() || DEFAULT_TIMEZONE,
  };
}

/** The scheduler skips an agent after this many failures in a row. */
const MAX_CONSECUTIVE_FAILURES = 5;

/** False when the scheduler will not start the agent, whatever its next run says. */
function willAgentRun(strategy: AgentStrategy): boolean {
  return (
    strategy.isActive &&
    !strategy.requiresManualReactivation &&
    strategy.consecutiveFailures < MAX_CONSECUTIVE_FAILURES
  );
}

/**
 * An agent runs on its own frequency. `consecutiveFailures` resets to 0 on a
 * successful run, so any positive count means the latest run failed; a paused
 * agent reads as paused first.
 */
export function toAgentScheduledItem(strategy: AgentStrategy): ScheduledItem {
  const status: ScheduledStatus =
    !strategy.isActive || isPausedForLowCredits(strategy)
      ? 'paused'
      : strategy.consecutiveFailures > 0
        ? 'failed'
        : 'active';

  return {
    cadence: { frequency: strategy.runFrequency, kind: 'frequency' },
    id: strategy.id,
    kind: 'agent',
    lastRunAt: strategy.lastRunAt ?? null,
    name: strategy.label,
    nextRunAt: willAgentRun(strategy) ? (strategy.nextRunAt ?? null) : null,
    status,
    timezone: strategy.timezone?.trim() || DEFAULT_TIMEZONE,
  };
}

/** A conversation on a cron; a failed last run shows as failed unless it is paused. */
export function toConversationScheduledItem(
  conversation: ScheduledConversation,
): ScheduledItem {
  const status: ScheduledStatus = !conversation.isEnabled
    ? 'paused'
    : conversation.lastStatus === 'failed'
      ? 'failed'
      : 'active';

  return {
    cadence: { cron: conversation.schedule, kind: 'cron' },
    id: conversation.id,
    kind: 'conversation',
    lastRunAt: conversation.lastRunAt ?? null,
    name: conversation.label,
    nextRunAt: conversation.isEnabled ? (conversation.nextRunAt ?? null) : null,
    status,
    threadId: conversation.threadId ?? null,
    timezone: conversation.timezone?.trim() || DEFAULT_TIMEZONE,
  };
}

/** A missing or unreadable instant sorts after every real one. */
function timeOf(value: string | null): number {
  if (!value) {
    return Number.MAX_SAFE_INTEGER;
  }
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? Number.MAX_SAFE_INTEGER : time;
}

/** Soonest next run first; paused schedules (no next run) sink, then by name. */
export function compareScheduledItems(
  left: ScheduledItem,
  right: ScheduledItem,
): number {
  const byNextRun = timeOf(left.nextRunAt) - timeOf(right.nextRunAt);
  return byNextRun !== 0 ? byNextRun : left.name.localeCompare(right.name);
}

export function buildScheduledItems(input: {
  conversations: readonly ScheduledConversation[];
  strategies: readonly AgentStrategy[];
  workflows: readonly WorkflowSummary[];
}): ScheduledItem[] {
  const workflowItems = input.workflows.flatMap((workflow) => {
    const item = toWorkflowScheduledItem(workflow);
    return item ? [item] : [];
  });

  return [
    ...workflowItems,
    ...input.strategies.map(toAgentScheduledItem),
    ...input.conversations.map(toConversationScheduledItem),
  ].sort(compareScheduledItems);
}

/** No selection in a facet means every value. */
export function filterScheduledItems(
  items: readonly ScheduledItem[],
  { kinds, query, statuses }: ScheduledFilters,
): ScheduledItem[] {
  const term = query.trim().toLowerCase();

  return items.filter(
    (item) =>
      (kinds.length === 0 || kinds.includes(item.kind)) &&
      (statuses.length === 0 || statuses.includes(item.status)) &&
      (term === '' || item.name.toLowerCase().includes(term)),
  );
}

/** The next run in the schedule's own timezone, so "9:00 AM" matches the cadence. Names the zone, as the calendar may use another. */
export function formatScheduledTime(
  value: string | null,
  timezone: string,
): string | null {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  const options: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    month: 'short',
    timeZoneName: 'short',
    weekday: 'short',
  };
  try {
    return new Intl.DateTimeFormat('en-US', {
      ...options,
      timeZone: timezone,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      ...options,
      timeZone: DEFAULT_TIMEZONE,
    }).format(date);
  }
}
