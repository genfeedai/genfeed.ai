import type { Platform, ReviewRejectionReason } from '@genfeedai/contracts';
import type {
  ICredential,
  IPost,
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

/** What the reviewer picked for a draft; anything left out keeps its default. */
export interface ReviewDraftChoice {
  credentialIds?: string[];
  scheduledDate?: string;
}

/** Where a draft goes and when, as approving it now would make it. */
export interface ReviewDraftPlan {
  /** Every account it can go to, the ones on its own network first. */
  accounts: ICredential[];
  /** The post itself already says exactly this. */
  isSaved: boolean;
  /** The network the draft was written for, when it names one. */
  network: Platform | null;
  /** The accounts it goes to, one post each. */
  picked: ICredential[];
  scheduledDate?: string;
}

/** One thing to decide: a generated draft, or a request that waits for a yes. */
export type ReviewPiece = ReviewDraftPiece | ReviewRequestPiece;

/** A decision that waits a few seconds, so it can still be taken back. */
export interface HeldReviewDecision {
  action: 'approve' | 'reject' | 'request_changes';
  /** Sent at once: nothing goes out from it, so there is nothing to undo. */
  isFinal?: boolean;
  pieces: ReviewPiece[];
  /** When the approved piece goes out. */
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
  /** Null for a piece that is not posted to an account. */
  getPlan: (
    piece: ReviewDraftPiece,
    post?: IPost | null,
  ) => ReviewDraftPlan | null;
  onApprove: (piece: ReviewDraftPiece, choice: ReviewDraftChoice) => void;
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
  onPlanChange: (piece: ReviewDraftPiece, choice: ReviewDraftChoice) => void;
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
  /** The side panel shows a post's own detail instead of the draft's. */
  isPostDetailOpen: boolean;
  piece: ReviewPiece;
  queue: ReviewQueueState;
}

export interface ReviewDraftContentProps {
  /** The decision, under the text it is about. */
  children: ReactNode;
  isActioning: boolean;
  isRewriting: boolean;
  onPlanChange: (choice: ReviewDraftChoice) => void;
  piece: ReviewDraftPiece;
  plan: ReviewDraftPlan | null;
  /** The post behind the draft, once it has loaded. */
  post: IPost | null;
}

export interface ReviewDraftTargetProps {
  /** False once the draft is decided. */
  canChange: boolean;
  isDisabled: boolean;
  onPick: (credentialIds: string[]) => void;
  plan: ReviewDraftPlan;
}

export interface ReviewDetailSectionProps {
  children: ReactNode;
  title: string;
}

export interface ReviewDetailRowProps {
  label: string;
  value: ReactNode;
}

export interface ReviewDraftDetailsProps {
  /** False once the draft is decided. */
  canChange: boolean;
  /** The date is changed here, because the page itself has no room for it. */
  hasDatePicker: boolean;
  isActioning: boolean;
  onAssign: (assigneeId: string) => void;
  onPlanChange: (choice: ReviewDraftChoice) => void;
  onUnassign: () => void;
  piece: ReviewDraftPiece;
  plan: ReviewDraftPlan | null;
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
  /** Approving waits until the piece has an account to go to. */
  isAccountMissing?: boolean;
  isBusy: boolean;
  /** Approving puts the piece on the calendar, so it needs a date. */
  isScheduling?: boolean;
  /** Shown above the buttons. */
  notice?: ReactNode;
  onApprove: (scheduledDate?: string) => void;
  /** Shows the date above the buttons, to change it before approving. */
  onDateChange?: (scheduledDate: string) => void;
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
  /** The date that has passed; left out when there was none. */
  plannedDate?: string;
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
