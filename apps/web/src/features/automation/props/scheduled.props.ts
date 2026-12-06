/** What a schedule runs. Scheduled conversations join once their API exists. */
export type ScheduledKind = 'agent' | 'workflow';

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
  timezone: string;
}

export interface ScheduledTableProps {
  isFiltered: boolean;
  items: ScheduledItem[];
  onEditWorkflowSchedule: (workflowId: string) => void;
  onRunNow: (item: ScheduledItem) => Promise<void>;
  onToggle: (item: ScheduledItem) => Promise<void>;
}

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
  error: Error | null;
  isLoading: boolean;
  items: ScheduledItem[];
  /** Pause a schedule that is running, resume one that is paused. */
  onToggle: (item: ScheduledItem) => Promise<void>;
  onRunNow: (item: ScheduledItem) => Promise<void>;
  refresh: () => Promise<void>;
}
