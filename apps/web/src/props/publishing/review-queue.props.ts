import type { ReviewRejectionReason } from '@genfeedai/contracts';
import type {
  IReviewInboxItem,
  ITurboRunItem,
  ITurboRunSummary,
  ReviewInboxDecision,
} from '@genfeedai/contracts/interfaces';
import type { ReactNode, RefCallback } from 'react';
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

/** A decision that waits a few seconds, so it can still be taken back. */
export interface HeldReviewDecision {
  action: 'approve' | 'reject' | 'request_changes';
  /** Sent at once: nothing goes out from it, so there is nothing to undo. */
  isFinal?: boolean;
  pieces: ReviewPiece[];
  /** The new date a late piece was approved for. */
  scheduledDate?: string;
  /** Saves the decision. Reports its own failure and never rejects. */
  send: () => Promise<void>;
}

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
  /** The decision that can still be undone. */
  held: HeldReviewDecision | null;
  isActioning: boolean;
  /** The address names a piece or a batch that is gone or not visible. */
  isLinkedPieceMissing: boolean;
  isLoading: boolean;
  isRefreshing: boolean;
  isRewriteStarting: boolean;
  /** A decision is still on its way to the server. */
  isSavingDecision: boolean;
  onApprove: (piece: ReviewDraftPiece, scheduledDate?: string) => void;
  onAssign: (piece: ReviewDraftPiece, assigneeId: string) => Promise<void>;
  onBatchChange: (turboRunId: string | null) => void;
  onBulkDecide: (decision: ReviewInboxDecision) => void;
  onBulkRewrite: () => Promise<void>;
  onClearSelection: () => void;
  onDecideRequest: (
    piece: ReviewRequestPiece,
    decision: ReviewInboxDecision,
  ) => void;
  onDiscardBatch: () => void;
  onFilterChange: (filters: ReviewStatusFilter[]) => void;
  onOpenPiece: (piece: ReviewPiece) => void;
  onRefuse: (piece: ReviewDraftPiece, refusal: ReviewRefusal) => void;
  onRequestChanges: (piece: ReviewDraftPiece, note: string) => void;
  onRequestSettled: (piece: ReviewRequestPiece) => void;
  onSelectAll: () => void;
  onToggleSelect: (piece: ReviewPiece) => void;
  onUnassign: (piece: ReviewDraftPiece) => Promise<void>;
  onUndo: () => void;
  onViewChange: (view: ReviewViewMode) => void;
  /** Goes on the page itself, so leaving it sends the waiting decision. */
  pageRef: RefCallback<HTMLElement>;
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
  /** Why the viewer cannot approve; the button is disabled and says so. */
  approveBlockedReason?: string;
  /** Opens this page instead of approving in place, with the link's text. */
  approveLink?: { href: string; label: string };
  /** False once decided, or when only someone else may decide. */
  canDecide: boolean;
  /** A draft is refused with a reason and can be sent back for changes. */
  hasFeedback: boolean;
  isBusy: boolean;
  /** Shown above the buttons. */
  notice?: ReactNode;
  onApprove: (scheduledDate?: string) => void;
  onNext?: () => void;
  onPrevious?: () => void;
  onRefuse: (refusal: ReviewRefusal) => void;
  onRequestChanges: (note: string) => void;
  /** When the piece goes out; approving asks for a new date once it passed. */
  plannedDate?: string;
  /** Takes the place of the buttons when there is nothing to decide. */
  status?: string;
}

export interface ReviewUndoBarProps {
  held: HeldReviewDecision;
  onUndo: () => void;
}

export interface ReviewKeyHintProps {
  keyName: string;
}

export interface ReviewNewDateProps {
  buttonClassName: string;
  /** The viewer may not approve; leaving the step stays possible. */
  isApproveBlocked: boolean;
  isDisabled: boolean;
  onApprove: (scheduledDate: string) => void;
  onCancel: () => void;
  plannedDate: string;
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
  /** Why the viewer cannot approve; the button is disabled and says so. */
  approveBlockedReason?: string;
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
