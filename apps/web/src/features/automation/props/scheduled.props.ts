import type { ScheduledConversation } from '@genfeedai/services/automation/scheduled-conversations.service';

/** What a schedule runs: an agent, a workflow, or a conversation an agent holds. */
export type ScheduledKind = 'agent' | 'conversation' | 'workflow';

export type ScheduledStatus = 'active' | 'failed' | 'paused';

/** One row of the Scheduled page, whatever it runs. */
export interface ScheduledItem {
  /** Cadence label key (`common.automation.scheduled.cadence.*`) or a cron the cadence helper describes. */
  cadence:
    | { cron: string; kind: 'cron' }
    | { frequency: string; kind: 'frequency' };
  id: string;
  kind: ScheduledKind;
  lastRunAt: string | null;
  name: string;
  nextRunAt: string | null;
  status: ScheduledStatus;
  /** A conversation's thread, once it has run; the row opens it. */
  threadId?: string | null;
  timezone: string;
}

/** What the scheduled conversation dialog edits. */
export interface ScheduledConversationFormState {
  agentType: string;
  cronExpression: string;
  isCustomCadence: boolean;
  isEnabled: boolean;
  label: string;
  prompt: string;
  timezone: string;
}

export interface ScheduledTableProps {
  isFiltered: boolean;
  items: ScheduledItem[];
  onEditConversation: (conversationId: string) => void;
  onEditWorkflowSchedule: (workflowId: string) => void;
  onRunNow: (item: ScheduledItem) => Promise<void>;
  onToggle: (item: ScheduledItem) => Promise<void>;
}

export interface ScheduledItemProps {
  item: ScheduledItem;
}

/** What a schedule's row and its side panel need to act on it. */
export type ScheduledItemActionsProps = ScheduledItemProps &
  Omit<ScheduledTableProps, 'isFiltered' | 'items'>;

export interface ScheduledFilters {
  kinds: readonly string[];
  query: string;
  statuses: readonly string[];
}

export interface UseScheduledItemsOptions {
  brandId?: string;
  isReady: boolean;
}

export interface UseScheduledItemsReturn {
  /** The stored rows behind the conversation items, for the edit dialog. */
  conversations: ScheduledConversation[];
  error: Error | null;
  /** One kind of schedule failed to load while others are shown. */
  hasPartialError: boolean;
  isLoading: boolean;
  items: ScheduledItem[];
  /** Pause a schedule that is running, resume one that is paused. */
  onToggle: (item: ScheduledItem) => Promise<void>;
  onRunNow: (item: ScheduledItem) => Promise<void>;
  refresh: () => Promise<void>;
}
