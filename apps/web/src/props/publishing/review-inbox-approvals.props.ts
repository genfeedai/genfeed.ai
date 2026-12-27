import type {
  IReviewInboxItem,
  ReviewInboxDecision,
  ReviewInboxItemSource,
} from '@genfeedai/contracts/interfaces';

/**
 * Workflow review gates and MCP approvals in the publishing review inbox
 * (#7340), as the review queue hook hands them to the view.
 */
export interface ReviewInboxApprovalsState {
  /** Rows that pass the source filter. */
  items: IReviewInboxItem[];
  error: Error | null;
  isLoading: boolean;
  /** Empty selection shows every source. */
  sourceFilters: readonly ReviewInboxItemSource[];
  decidingItemId: string | null;
  /** A bulk decision is running, so no other decision may start. */
  isBulkDeciding: boolean;
  onSourceFilterChange: (sources: ReviewInboxItemSource[]) => void;
  onDecide: (
    item: IReviewInboxItem,
    decision: ReviewInboxDecision,
    /** Runs once the decision is saved, before the list reloads. */
    onSettled?: () => void,
  ) => Promise<void>;
  /** Answers an agent question through the thread's own answer route. */
  onAnswer: (
    item: IReviewInboxItem,
    answer: ReviewInboxQuestionAnswer,
    onSettled?: () => void,
  ) => Promise<void>;
  /** Decides the items in one batch request; one summary notification, one refetch. */
  onDecideMany: (
    items: readonly IReviewInboxItem[],
    decision: ReviewInboxDecision,
  ) => Promise<void>;
  refresh: () => Promise<void>;
}

/** What a member picked or typed for an agent question. */
export interface ReviewInboxQuestionAnswer {
  answer: string;
  optionIds?: string[];
}

export interface ReviewInboxQuestionAnswerProps {
  item: IReviewInboxItem;
  isDisabled: boolean;
  onAnswer: (
    item: IReviewInboxItem,
    answer: ReviewInboxQuestionAnswer,
  ) => Promise<void>;
}
