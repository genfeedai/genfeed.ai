import type { TaskStatus } from '@genfeedai/contracts/interfaces';

const STATUS_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  backlog: ['todo', 'in_progress', 'cancelled'],
  blocked: ['todo', 'in_progress', 'cancelled'],
  cancelled: ['backlog', 'todo'],
  done: ['in_progress'],
  failed: ['backlog', 'in_progress'],
  in_progress: ['blocked', 'in_review', 'done', 'failed', 'cancelled'],
  in_review: ['in_progress', 'done', 'cancelled'],
  todo: ['in_progress', 'blocked', 'backlog', 'cancelled'],
};

export function allowedTaskStatuses(
  current: TaskStatus,
): readonly TaskStatus[] | undefined {
  return STATUS_TRANSITIONS[current];
}

/** Whether a task may move from `current` to `next`; staying put is allowed. */
export function canTransitionTaskStatus(
  current: TaskStatus,
  next: TaskStatus,
): boolean {
  return (
    current === next || Boolean(allowedTaskStatuses(current)?.includes(next))
  );
}
