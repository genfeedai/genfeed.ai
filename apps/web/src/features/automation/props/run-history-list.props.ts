import type {
  IPageTotals,
  IWorkflowExecution,
} from '@genfeedai/contracts/interfaces';
import type { TableSortDirection } from '@genfeedai/props/ui/display/table.props';

export interface RunHistoryListProps {
  executions: IWorkflowExecution[];
  /** Needed with `isPaginated`. */
  pageTotals?: IPageTotals;
  isLoading: boolean;
  /** For a narrow place: name, when and status, and the whole row opens the run. */
  isCompact?: boolean;
  /** Runs that are going on now first, under their own heading. */
  isGrouped?: boolean;
  /** Render URL-driven server pagination under the table. */
  isPaginated?: boolean;
  /** Offers to cancel a run that is going on. */
  onCancel?: (id: string) => void;
  onClearFilter?: () => void;
  /** Server-side sort (paginated lists): only status, duration and started sort. */
  onSortChange?: (key: string, direction: TableSortDirection) => void;
  sortDirection?: TableSortDirection;
  sortKey?: string;
}

export interface ExecutionCreditsSummary {
  value: number;
  isEstimate: boolean;
}
