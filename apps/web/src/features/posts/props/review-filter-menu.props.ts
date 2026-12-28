import type { ReviewInboxItemSource } from '@genfeedai/contracts/interfaces';
import type {
  ReviewFilterCounts,
  ReviewStatusFilter,
} from '@/props/publishing/review-filters.props';

interface ReviewFilterMenuBatchOption {
  label: string;
  value: string;
}

export interface ReviewFilterMenuProps {
  activeFilters: readonly ReviewStatusFilter[];
  activeSources: readonly ReviewInboxItemSource[];
  activeTurboRunId: string | null;
  /** Sits inside a `SearchField`'s trailing edge: a compact trigger. */
  isAttached?: boolean;
  /** Null while only the batches with waiting drafts are loaded. */
  filterCounts: ReviewFilterCounts | null;
  turboRunOptions: readonly ReviewFilterMenuBatchOption[];
  onFilterChange: (filters: ReviewStatusFilter[]) => void;
  onSourceChange: (sources: ReviewInboxItemSource[]) => void;
  onTurboRunChange: (turboRunId: string | null) => void;
}
