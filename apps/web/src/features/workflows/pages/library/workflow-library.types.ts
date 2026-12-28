import type { CollectionOverflowAction } from '@genfeedai/props/ui/collection/collection.props';
import type { WorkflowSummary } from '@/features/workflows/services/workflow-api';

/**
 * Props for the library's gallery tile. They reference the app-local
 * `WorkflowSummary`, which `packages/props` cannot import, so they live beside
 * the feature like the other workflow feature props.
 */
export interface WorkflowLibraryItemProps {
  workflow: WorkflowSummary;
  executionCount?: number;
  isReadOnly?: boolean;
  openHref: string;
  isSelected: boolean;
  isSystemWorkflow: boolean;
  overflowActions: CollectionOverflowAction[];
  onToggleSelected: () => void;
  onToggleSchedule: (isEnabled: boolean) => void;
}

export interface WorkflowStatusBadgesProps {
  workflow: WorkflowSummary;
  isSystemWorkflow: boolean;
}

export interface WorkflowFactLineProps {
  workflow: WorkflowSummary;
  className?: string;
}

export interface WorkflowScheduleSwitchProps {
  workflow: WorkflowSummary;
  onToggleSchedule: (isEnabled: boolean) => void;
}
