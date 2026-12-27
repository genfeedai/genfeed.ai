import type { ReviewRejectionReason } from '@genfeedai/contracts';
import type {
  IReviewInboxItem,
  ITurboRunItem,
  ITurboRunSummary,
  ReviewInboxDecision,
} from '@genfeedai/contracts/interfaces';
import type {
  ReviewFilterCounts,
  ReviewStatusFilter,
} from '@/props/publishing/review-filters.props';
import type { ReviewInboxApprovalsState } from '@/props/publishing/review-inbox-approvals.props';
import type { ReviewRewriteProgressProps } from '@/props/publishing/review-rewrite-progress.props';

/** `one` shows a single piece in full, `all` shows every piece as a card. */
type ReviewViewMode = 'one' | 'all';

/** What the address says about the page: the only record of what is open. */
export interface ReviewAddress {
  /** Limits the page to one batch. */
  turboRunId: string | null;
  filters: ReviewStatusFilter[];
  /** The piece the address opens, when it names one. */
  piece: ReviewPieceRef | null;
  view: ReviewViewMode;
}

export interface ReviewPieceRef {
  id: string;
  kind: ReviewPiece['kind'];
  /** The batch a draft belongs to; null for a request or an older link. */
  turboRunId: string | null;
}

export interface ReviewDraftPiece {
  id: string;
  item: ITurboRunItem;
  kind: 'draft';
  run: ITurboRunSummary;
}

export interface ReviewRequestPiece {
  id: string;
  kind: 'request';
  request: IReviewInboxItem;
}

/** One thing to decide: a generated draft, or a request that waits for a yes. */
export type ReviewPiece = ReviewDraftPiece | ReviewRequestPiece;

interface ReviewRefusal {
  note?: string;
  reason?: ReviewRejectionReason;
}

export interface ReviewQueueState {
  activePiece: ReviewPiece | null;
  approvals: ReviewInboxApprovalsState;
  turboRunId: string | null;
  batches: ITurboRunSummary[];
  canDiscardBatch: boolean;
  /** Set when drafts or requests could not be loaded. */
  error: Error | null;
  /** Null while only the batches with waiting drafts are loaded. */
  filterCounts: ReviewFilterCounts | null;
  filters: ReviewStatusFilter[];
  isActioning: boolean;
  /** The address names a piece that is decided, deleted or not visible. */
  isLinkedPieceMissing: boolean;
  isLoading: boolean;
  isRefreshing: boolean;
  isRewriteStarting: boolean;
  onApprove: (piece: ReviewDraftPiece) => Promise<void>;
  onAssign: (piece: ReviewDraftPiece, assigneeId: string) => Promise<void>;
  onBatchChange: (turboRunId: string | null) => void;
  onBulkDecide: (decision: ReviewInboxDecision) => void;
  onBulkRewrite: () => Promise<void>;
  onClearSelection: () => void;
  onDecideRequest: (
    piece: ReviewRequestPiece,
    decision: ReviewInboxDecision,
  ) => Promise<void>;
  onDiscardBatch: () => void;
  onFilterChange: (filters: ReviewStatusFilter[]) => void;
  onOpenPiece: (piece: ReviewPiece) => void;
  onRefuse: (piece: ReviewDraftPiece, refusal: ReviewRefusal) => Promise<void>;
  onRequestChanges: (piece: ReviewDraftPiece, note: string) => Promise<void>;
  onRequestSettled: (piece: ReviewRequestPiece) => void;
  onSelectAll: () => void;
  onToggleSelect: (piece: ReviewPiece) => void;
  onUnassign: (piece: ReviewDraftPiece) => Promise<void>;
  onViewChange: (view: ReviewViewMode) => void;
  pieces: ReviewPiece[];
  refresh: () => Promise<void>;
  rewriteProgress: ReviewRewriteProgressProps | null;
  rewritingIds: ReadonlySet<string>;
  /** Pieces that can be decided in bulk. */
  selectableCount: number;
  /** Selected drafts all come from one batch, so they can be rewritten. */
  canRewriteSelection: boolean;
  selectedKeys: ReadonlySet<string>;
  view: ReviewViewMode;
}

export interface ReviewFocusProps {
  piece: ReviewPiece;
  queue: ReviewQueueState;
}

export interface ReviewDraftContentProps {
  isActioning: boolean;
  isRewriting: boolean;
  onAssign: (assigneeId: string) => void;
  onUnassign: () => void;
  piece: ReviewDraftPiece;
}

export interface ReviewDraftDetailsProps {
  isActioning: boolean;
  onAssign: (assigneeId: string) => void;
  onUnassign: () => void;
  piece: ReviewDraftPiece;
}

export interface ReviewRequestContentProps {
  isDisabled: boolean;
  onAnswer: ReviewInboxApprovalsState['onAnswer'];
  piece: ReviewRequestPiece;
}

export interface ReviewDecisionBarProps {
  /** Opens this page instead of approving in place, with the link's text. */
  approveLink?: { href: string; label: string };
  /** False once decided, or when only someone else may decide. */
  canDecide: boolean;
  /** A draft is refused with a reason and can be sent back for changes. */
  hasFeedback: boolean;
  isBusy: boolean;
  onApprove: () => void;
  onNext?: () => void;
  onPrevious?: () => void;
  onRefuse: (refusal: ReviewRefusal) => void;
  onRequestChanges: (note: string) => void;
  /** Takes the place of the buttons when there is nothing to decide. */
  status?: string;
}

export interface ReviewCardsProps {
  queue: ReviewQueueState;
}

export interface ReviewCardProps {
  index: number;
  isRewriting: boolean;
  isSelected: boolean;
  onOpen: () => void;
  onToggleSelect: () => void;
  piece: ReviewPiece;
}

export interface ReviewBulkBarProps {
  canRewrite: boolean;
  isDisabled: boolean;
  isRewriteDisabled: boolean;
  isRewriteStarting: boolean;
  onApprove: () => void;
  onClear: () => void;
  onRefuse: () => void;
  onRewrite: () => void;
  onSelectAll: () => void;
  selectedCount: number;
  totalCount: number;
}
