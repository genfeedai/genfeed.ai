import type {
  IPageTotals,
  IWorkflowExecution,
} from '@genfeedai/contracts/interfaces';
import type { TableSortDirection } from '@genfeedai/props/ui/display/table.props';

export interface RunHistoryListProps {
  executions: IWorkflowExecution[];
  pageTotals: IPageTotals;
  isLoading: boolean;
  /** Render URL-driven server pagination under the table. */
  isPaginated?: boolean;
  /** Heading above the table. Leave it out when the section already has one. */
  label?: string;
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
