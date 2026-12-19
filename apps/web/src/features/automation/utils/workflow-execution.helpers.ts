import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import type { ExecutionCreditsSummary } from '@/features/automation/props/run-history-list.props';
import type { WorkflowExecutionTranslate } from '@/features/automation/props/workflow-execution-card.props';

const EXECUTION_STATUS_KEYS: Record<WorkflowExecutionStatus, string> = {
  [WorkflowExecutionStatus.CANCELLED]: 'statusCancelled',
  [WorkflowExecutionStatus.COMPLETED]: 'statusCompleted',
  [WorkflowExecutionStatus.FAILED]: 'statusFailed',
  [WorkflowExecutionStatus.PENDING]: 'statusPending',
  [WorkflowExecutionStatus.RUNNING]: 'statusRunning',
};

/** Plain function (not a hook) so it can be used from `render` callbacks;
 * pass a `common.automation.workflowExecutions`-scoped translate. */
export function getExecutionStatusLabel(
  status: WorkflowExecutionStatus,
  translate: WorkflowExecutionTranslate,
): string {
  return translate(EXECUTION_STATUS_KEYS[status]);
}

/**
 * Runs recorded before the first start was kept have a `startedAt` (and a
 * `durationMs`) that cover only their last continuation, so an earlier step
 * start wins.
 */
export function getExecutionStartedAt(
  execution: Pick<IWorkflowExecution, 'startedAt'> & {
    nodeResults?: { startedAt?: string | null }[];
  },
): string | undefined {
  return [
    execution.startedAt,
    ...(execution.nodeResults ?? []).map((step) => step.startedAt),
  ]
    .flatMap((value) => (value ? [value] : []))
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
}

/** From the run's first start to its end. */
export function getExecutionDurationMs(
  execution: Pick<
    IWorkflowExecution,
    'completedAt' | 'durationMs' | 'startedAt'
  > & { nodeResults?: { startedAt?: string | null }[] },
): number | undefined {
  const startedAt = getExecutionStartedAt(execution);
  if (startedAt && execution.completedAt) {
    const elapsed = Date.parse(execution.completedAt) - Date.parse(startedAt);
    if (elapsed > 0) return elapsed;
  }
  return execution.durationMs || undefined;
}

export function formatExecutionDuration(ms?: number): string {
  if (!ms) return '—';
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/** Plain function (not a hook) so it can be used from `render` callbacks;
 * pass a `common.automation.workflowExecutions`-scoped translate. */
export function formatExecutionRelativeTime(
  date: string,
  translate: WorkflowExecutionTranslate,
): string {
  const minutes = Math.floor((Date.now() - new Date(date).getTime()) / 60000);
  if (minutes < 1) return translate('justNow');
  if (minutes < 60) return translate('minutesAgo', { minutes });
  const hours = Math.floor(minutes / 60);
  return hours < 24
    ? translate('hoursAgo', { hours })
    : translate('daysAgo', { days: Math.floor(hours / 24) });
}

/**
 * Reconciled credits first, then the pre-run estimate, then the legacy
 * engine counter. Estimates are flagged so the table can mark them.
 */
export function getExecutionCredits(
  execution: Partial<Pick<IWorkflowExecution, 'accounting' | 'creditsUsed'>>,
): ExecutionCreditsSummary {
  const accounting = execution.accounting;
  if (accounting) {
    if (accounting.actualCredits !== null && accounting.actualCredits > 0) {
      return { isEstimate: false, value: accounting.actualCredits };
    }
    if (accounting.knownActualCredits > 0) {
      return { isEstimate: false, value: accounting.knownActualCredits };
    }
    if (
      accounting.estimatedCredits !== null &&
      accounting.estimatedCredits > 0
    ) {
      return { isEstimate: true, value: accounting.estimatedCredits };
    }
  }
  // Executions without accounting can also arrive without `creditsUsed`;
  // treat that as zero rather than crashing the history row.
  return { isEstimate: false, value: execution.creditsUsed ?? 0 };
}
