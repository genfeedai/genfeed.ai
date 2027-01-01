import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { useRegisterBreadcrumbLeaf } from '@genfeedai/contexts/ui/breadcrumb-leaf-context';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { getBrandEntityId } from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
import { TurboRunStatus } from '@genfeedai/contracts';
import type { ReviewInboxDecision } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isCollectionFetchReady,
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useSelectedIdParam } from '@hooks/ui/use-selected-id-param/use-selected-id-param';
import { NotificationsService } from '@services/core/notifications.service';
import { normalizeOperationError } from '@services/core/operation-error';
import {
  type TurboRunActionRequest,
  TurboRunsService,
} from '@services/turbo/turbo-runs.service';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { useUsageCostText } from '@/hooks/data/billing/use-usage-cost-text/use-usage-cost-text';
import type { ReviewInboxApprovalsState } from '@/props/publishing/review-inbox-approvals.props';
import type {
  ReviewDraftChoice,
  ReviewDraftPiece,
  ReviewPiece,
  ReviewPieceRef,
  ReviewQueueState,
  ReviewRequestPiece,
} from '@/props/publishing/review-queue.props';
import {
  areReviewFiltersEqual,
  getReviewFilterCounts,
  getVisibleReviewItems,
  searchReviewItems,
} from './components/review-filters.helpers';
import {
  findPiece,
  getNextPiece,
  getPieceKey,
  isPieceSelectable,
  splitDraftText,
  toDraftPieces,
  toPieceRef,
  toRequestPieces,
} from './components/review-piece.helpers';
import {
  getReviewAccounts,
  isPlanComplete,
  resolveDraftPlan,
} from './components/review-plan.helpers';
import { isLateDraft } from './components/review-schedule.helpers';
import { useHeldDecision } from './useHeldDecision';
import { DEFAULT_REVIEW_FILTERS, useReviewAddress } from './useReviewAddress';
import {
  REVIEW_RUN_QUERY_KEY,
  REVIEW_RUNS_QUERY_KEY,
  useReviewDraftActions,
} from './useReviewDraftActions';
import { REVIEW_POST_QUERY_KEY } from './useReviewDraftPost';
import { isAgentSourceVisible } from './useReviewInboxApprovals';
import { useTurboRewriteJob } from './useTurboRewriteJob';

/** The most batches the API returns at once. */
const WAITING_RUNS_LIMIT = 100;
const RECENT_RUNS_LIMIT = 50;

/**
 * One queue of everything that needs a yes or a no: the requests that hold up
 * a workflow, an agent or a connected client, then the drafts of every batch.
 */
export function useReviewQueueContent(
  search: string,
  approvals: ReviewInboxApprovalsState,
): ReviewQueueState & {
  selectedPostId: string | null;
  setSelectedPostId: (postId: string | null) => void;
} {
  const translate = useTranslations('pages.publishing.review');
  const translateInbox = useTranslations('pages.publishing.review.inbox');
  const notifications = NotificationsService.getInstance();
  const { brands } = useBrand();
  const { openConfirm } = useConfirmModal();
  const describeCost = useUsageCostText();
  const queryClient = useQueryClient();
  const collectionScope = useCollectionScope();
  const { brandId, organizationId } = collectionScope;
  const isScopeReady = isCollectionFetchReady(collectionScope);
  const getTurboRunsService = useAuthedService((token: string) =>
    TurboRunsService.getInstance(token),
  );
  const { address, changeAddress } = useReviewAddress();
  const { turboRunId, filters } = address;
  const [selectedPostId, setSelectedPostId] = useSelectedIdParam();
  const { assignDraft, confirmDiscard, decideDrafts, isActioning } =
    useReviewDraftActions();
  const { decidedKeys, decide, held, pageRef, undo } = useHeldDecision();
  // What an address without a piece shows. Kept, so a new draft that arrives
  // on top never swaps the piece under the reviewer's finger.
  const [pinnedRef, setPinnedRef] = useState<ReviewPieceRef | null>(null);
  const [pickedKeys, setPickedKeys] = useState<ReadonlySet<string>>(new Set());
  // Kept per piece, so moving through the queue never loses a pick.
  const [choices, setChoices] = useState<
    ReadonlyMap<string, ReviewDraftChoice>
  >(new Map());
  const [startedRewriteRunId, setStartedRewriteRunId] = useState<string | null>(
    null,
  );

  const isWaitingOnly = areReviewFiltersEqual(filters, DEFAULT_REVIEW_FILTERS);
  const runsQuery = useQuery({
    enabled: isScopeReady,
    queryFn: async () => {
      const runs = await (await getTurboRunsService()).getTurboRuns({
        ...toBrandListParams({ brandId }),
        ...(isWaitingOnly
          ? { limit: WAITING_RUNS_LIMIT, needsReview: true }
          : { limit: RECENT_RUNS_LIMIT }),
      });
      if (!Array.isArray(runs)) {
        throw new Error('The review batches response is not a list');
      }
      return runs;
    },
    queryKey: [
      REVIEW_RUNS_QUERY_KEY,
      organizationId,
      brandId,
      isWaitingOnly ? 'waiting' : 'recent',
    ],
  });
  const listedRuns = runsQuery.data;

  // A link or a batch filter can name a batch the list does not hold.
  const linkedRunId = turboRunId ?? address.piece?.turboRunId ?? null;
  const isLinkedRunListed = Boolean(
    listedRuns?.some((run) => run.id === linkedRunId),
  );
  const linkedRunQuery = useQuery({
    enabled: linkedRunId !== null && !runsQuery.isPending && !isLinkedRunListed,
    queryFn: async () => {
      const service = await getTurboRunsService();
      try {
        return await service.getTurboRun(linkedRunId ?? '');
      } catch (error) {
        // An old or mistyped link names a batch that is not there, which says
        // nothing about the rest of the queue.
        if (normalizeOperationError('review-batch', error).status === 404) {
          return null;
        }
        throw error;
      }
    },
    queryKey: [REVIEW_RUN_QUERY_KEY, linkedRunId],
  });
  const linkedRun =
    linkedRunId !== null && !isLinkedRunListed ? linkedRunQuery.data : null;

  const runs = useMemo(
    () => [...(listedRuns ?? []), ...(linkedRun ? [linkedRun] : [])],
    [linkedRun, listedRuns],
  );
  const batch = runs.find((run) => run.id === turboRunId) ?? null;
  const drafts = useMemo(
    () =>
      toDraftPieces(runs).filter(
        (piece) => !decidedKeys.has(getPieceKey(piece)),
      ),
    [decidedKeys, runs],
  );
  const scopedDrafts = useMemo(
    () =>
      turboRunId
        ? drafts.filter((draft) => draft.run.id === turboRunId)
        : drafts,
    [turboRunId, drafts],
  );
  const filterCounts = useMemo(
    () =>
      isWaitingOnly
        ? null
        : getReviewFilterCounts(scopedDrafts.map((draft) => draft.item)),
    [isWaitingOnly, scopedDrafts],
  );

  const hasDrafts = isAgentSourceVisible(approvals.sourceFilters);
  // A request always waits, and it belongs to no batch.
  const hasRequests =
    !turboRunId && (filters.length === 0 || filters.includes('ready'));
  const pieces = useMemo<ReviewPiece[]>(() => {
    const visibleItems = new Set(
      hasDrafts
        ? searchReviewItems(
            getVisibleReviewItems(
              scopedDrafts.map((draft) => draft.item),
              filters,
            ),
            search,
          )
        : [],
    );
    return [
      ...(hasRequests
        ? toRequestPieces(approvals.items).filter(
            (piece) => !decidedKeys.has(getPieceKey(piece)),
          )
        : []),
      ...scopedDrafts.filter((draft) => visibleItems.has(draft.item)),
    ];
  }, [
    approvals.items,
    decidedKeys,
    filters,
    hasDrafts,
    hasRequests,
    scopedDrafts,
    search,
  ]);

  const isLoading =
    !isScopeReady ||
    runsQuery.isPending ||
    linkedRunQuery.isLoading ||
    approvals.isLoading;

  // A link opens its piece even when the filters would leave it out.
  const linkedPiece =
    findPiece(pieces, address.piece) ?? findPiece(drafts, address.piece);
  const breadcrumbItem = address.piece
    ? linkedPiece?.kind === 'draft'
      ? linkedPiece.item
      : undefined
    : batch?.items[0];
  useRegisterBreadcrumbLeaf(
    address.piece?.id ?? turboRunId ?? '',
    splitDraftText(
      breadcrumbItem?.caption?.trim() || breadcrumbItem?.prompt || '',
    ).title,
  );
  const defaultPiece = findPiece(pieces, pinnedRef) ?? pieces[0] ?? null;
  if (
    !isLoading &&
    defaultPiece &&
    (pinnedRef === null || getPieceKey(pinnedRef) !== getPieceKey(defaultPiece))
  ) {
    setPinnedRef(toPieceRef(defaultPiece));
  }
  // The address follows a moment after a decision; the piece it still names
  // was just decided, so it is not missing.
  const isPieceMissing =
    !isLoading &&
    address.piece !== null &&
    linkedPiece === null &&
    !decidedKeys.has(getPieceKey(address.piece));
  // A link that names a piece never opens another one in its place: the
  // reviewer could decide on something they were not asked about (#15179). The
  // whole queue shows instead, with nothing picked.
  const view = isPieceMissing ? 'all' : address.view;
  const activePiece = view === 'all' ? null : (linkedPiece ?? defaultPiece);
  const activeRunId = activePiece?.kind === 'draft' ? activePiece.run.id : null;

  const selectablePieces = useMemo(
    () => pieces.filter(isPieceSelectable),
    [pieces],
  );
  // Only what the reviewer can see is ever decided in bulk: a piece picked
  // before a search or a filter hid it is left out.
  const selectedPieces = useMemo(
    () =>
      selectablePieces.filter((piece) => pickedKeys.has(getPieceKey(piece))),
    [pickedKeys, selectablePieces],
  );
  const selectedKeys = useMemo(
    () => new Set(selectedPieces.map(getPieceKey)),
    [selectedPieces],
  );
  const selectedDraftRunIds = new Set(
    selectedPieces.map((piece) =>
      piece.kind === 'draft' ? piece.run.id : null,
    ),
  );
  // One background job rewrites the drafts of one batch.
  const [selectedRunId = null] =
    selectedDraftRunIds.size === 1 ? selectedDraftRunIds : [];

  const { refetch: refetchRuns } = runsQuery;
  const { refetch: refetchLinkedRun } = linkedRunQuery;
  const refresh = useCallback(async () => {
    await Promise.all([
      refetchRuns(),
      linkedRun ? refetchLinkedRun() : undefined,
      queryClient.invalidateQueries({ queryKey: [REVIEW_POST_QUERY_KEY] }),
    ]);
  }, [linkedRun, queryClient, refetchLinkedRun, refetchRuns]);

  const { isRewriteStarting, rewriteProgress, rewritingIds, startRewrite } =
    useTurboRewriteJob({
      onItemsRewritten: refresh,
      turboRunId:
        selectedRunId ??
        startedRewriteRunId ??
        turboRunId ??
        activeRunId ??
        scopedDrafts[0]?.run.id ??
        null,
    });

  const moveOn = (piece: ReviewPiece) => {
    const next = getNextPiece(pieces, piece);
    const nextRef = next ? toPieceRef(next) : null;
    setPinnedRef(nextRef);
    changeAddress({ piece: nextRef });
  };

  const openPiece = (piece: ReviewPiece) =>
    changeAddress({ piece: toPieceRef(piece), view: 'one' });

  const getPlan: ReviewQueueState['getPlan'] = (piece, post) =>
    resolveDraftPlan({
      accounts: getReviewAccounts(
        brands.find((brand) => getBrandEntityId(brand) === piece.run.brandId),
      ),
      choice: choices.get(getPieceKey(piece)),
      piece,
      post,
    });

  const onPlanChange: ReviewQueueState['onPlanChange'] = (piece, choice) =>
    setChoices((current) => {
      const key = getPieceKey(piece);
      return new Map(current).set(key, { ...current.get(key), ...choice });
    });

  const onApprove: ReviewQueueState['onApprove'] = (piece, choice) => {
    const { scheduledDate } = choice;
    const { postId } = piece.item;
    // An approved post with no date still needs one before it can go out.
    const needsDate = Boolean(
      postId && !scheduledDate && !piece.item.scheduledDate,
    );
    const isTaken = decide({
      action: 'approve',
      isFinal: needsDate,
      pieces: [piece],
      scheduledDate,
      send: async () => {
        const isApproved = await decideDrafts(
          piece.run.id,
          { action: 'approve', itemIds: [piece.id], ...choice },
          () => openPiece(piece),
        );
        if (isApproved && needsDate) setSelectedPostId(postId ?? null);
      },
    });
    if (!isTaken) return;
    // Undo, or a decision that is not saved, brings the piece back as picked.
    onPlanChange(piece, choice);
    moveOn(piece);
  };

  const decideDraft = (
    piece: ReviewDraftPiece,
    action: 'reject' | 'request_changes',
    details: Pick<TurboRunActionRequest, 'feedback' | 'rejectionReason'>,
  ) => {
    const isTaken = decide({
      action,
      pieces: [piece],
      send: async () => {
        await decideDrafts(
          piece.run.id,
          { action, itemIds: [piece.id], ...details },
          () => openPiece(piece),
        );
      },
    });
    if (isTaken) moveOn(piece);
  };

  const onDecideRequest: ReviewQueueState['onDecideRequest'] = (
    piece,
    decision,
  ) => {
    const isTaken = decide({
      action: decision,
      pieces: [piece],
      send: () => approvals.onDecide(piece.request, decision),
    });
    if (isTaken) moveOn(piece);
  };

  const onUndo = () => {
    const undone = undo();
    const [piece] = undone?.pieces ?? [];
    // Undoing one piece shows it again; undoing a selection leaves the cards.
    if (piece && undone?.pieces.length === 1) openPiece(piece);
  };

  const sendDecisions = async (
    decided: readonly ReviewPiece[],
    decision: ReviewInboxDecision,
  ) => {
    const draftGroups = new Map<
      string,
      { choice: ReviewDraftChoice; itemIds: string[]; runId: string }
    >();
    const requests: ReviewRequestPiece[] = [];
    for (const piece of decided) {
      if (piece.kind === 'request') {
        requests.push(piece);
      } else {
        // One request decides the drafts of a batch that need no change, and
        // those that go to the same accounts at the same time.
        const plan = decision === 'approve' ? getPlan(piece) : null;
        const choice: ReviewDraftChoice =
          plan && !plan.isSaved
            ? {
                credentialIds: plan.picked.map((account) => account.id),
                scheduledDate: plan.scheduledDate,
              }
            : {};
        const key = JSON.stringify([piece.run.id, choice]);
        const group = draftGroups.get(key) ?? {
          choice,
          itemIds: [],
          runId: piece.run.id,
        };
        group.itemIds.push(piece.id);
        draftGroups.set(key, group);
      }
    }
    for (const { choice, itemIds, runId } of draftGroups.values()) {
      await decideDrafts(runId, { action: decision, itemIds, ...choice });
    }
    if (requests.length > 0) {
      await approvals.onDecideMany(
        requests.map(({ request }) => request),
        decision,
      );
    }
  };

  const onBulkDecide = (decision: ReviewInboxDecision) => {
    // A piece without an account or a time to come is opened to pick one, so it
    // stays selected.
    const isUndecidable = (piece: ReviewPiece) => {
      if (decision !== 'approve' || piece.kind !== 'draft') return false;
      const plan = getPlan(piece);
      return plan ? !isPlanComplete(plan) : isLateDraft(piece.item);
    };
    const skippedCount = selectedPieces.filter(isUndecidable).length;
    const decided = selectedPieces.filter((piece) => !isUndecidable(piece));
    const decideSelected = () => {
      if (
        decided.length > 0 &&
        !decide({
          action: decision,
          pieces: decided,
          send: () => sendDecisions(decided, decision),
        })
      ) {
        return;
      }
      if (skippedCount > 0) {
        notifications.warning(
          translate('queue.bulkSkipped', { count: skippedCount }),
        );
      }
    };
    const requests = decided.filter((piece) => piece.kind === 'request');
    if (requests.length === 0) {
      decideSelected();
      return;
    }
    // A request runs as soon as it is approved, so it asks once more.
    const count = decided.length;
    const credits = requests.reduce(
      (sum, piece) => sum + (piece.request.estimatedCredits ?? 0),
      0,
    );
    openConfirm({
      confirmLabel: translateInbox(decision),
      isError: decision === 'reject',
      label: translateInbox(
        decision === 'reject' ? 'bulkRejectTitle' : 'bulkApproveTitle',
        { count },
      ),
      message:
        decision === 'reject'
          ? translateInbox('bulkRejectMessage', { count })
          : [
              translateInbox(
                credits > 0 ? 'bulkApproveUsageMessage' : 'bulkApproveMessage',
              ),
              describeCost(credits),
            ]
              .filter(Boolean)
              .join(' '),
      onConfirm: decideSelected,
    });
  };

  // The rewrite runs in the background: the page stays usable while it does.
  const onBulkRewrite = async () => {
    if (!selectedRunId || isActioning) return;
    setStartedRewriteRunId(selectedRunId);
    if (await startRewrite(selectedPieces.map((piece) => piece.id))) {
      setPickedKeys(new Set());
    }
  };

  const canDiscardBatch =
    batch !== null && batch.status !== TurboRunStatus.CANCELLED;

  return {
    activePiece,
    approvals,
    turboRunId,
    batches: runs,
    canDiscardBatch,
    canRewriteSelection: selectedRunId !== null,
    error: runsQuery.error ?? approvals.error ?? linkedRunQuery.error,
    filterCounts,
    filters,
    getPlan,
    held,
    isActioning,
    isLinkedPieceMissing:
      (address.piece ? isPieceMissing : turboRunId !== null && !batch) &&
      !isLoading &&
      linkedRunQuery.error === null &&
      approvals.error === null,
    isLoading,
    isRefreshing: runsQuery.isFetching || linkedRunQuery.isFetching,
    isRewriteStarting,
    isSavingDecision: decidedKeys.size > 0,
    onApprove,
    onAssign: (piece, assigneeId) =>
      assignDraft(piece.run.id, piece.id, assigneeId),
    onBatchChange: (nextRunId) =>
      changeAddress({ turboRunId: nextRunId, piece: null }),
    onBulkDecide,
    onBulkRewrite,
    onClearSelection: () => setPickedKeys(new Set()),
    onDecideRequest,
    onDiscardBatch: () => {
      if (batch && canDiscardBatch && !isActioning && decidedKeys.size === 0) {
        confirmDiscard(batch, () =>
          changeAddress({ turboRunId: null, piece: null }),
        );
      }
    },
    onFilterChange: (nextFilters) =>
      changeAddress({ filters: nextFilters, piece: null }),
    // From the cards, Back returns to them.
    onOpenPiece: (piece) =>
      changeAddress({ piece: toPieceRef(piece), view: 'one' }, view === 'all'),
    onPlanChange,
    onRefuse: (piece, { note, reason }) =>
      decideDraft(piece, 'reject', {
        feedback: note || undefined,
        rejectionReason: reason,
      }),
    onRequestChanges: (piece, note) =>
      decideDraft(piece, 'request_changes', { feedback: note }),
    onRequestSettled: moveOn,
    onSelectAll: () =>
      setPickedKeys(new Set(selectablePieces.map(getPieceKey))),
    onToggleSelect: (piece) => {
      const next = new Set(selectedKeys);
      if (!next.delete(getPieceKey(piece))) next.add(getPieceKey(piece));
      setPickedKeys(next);
    },
    onUnassign: (piece) => assignDraft(piece.run.id, piece.id, null),
    onUndo,
    onViewChange: (nextView) => changeAddress({ piece: null, view: nextView }),
    pageRef,
    pieces,
    refresh,
    rewriteProgress,
    rewritingIds,
    selectableCount: selectablePieces.length,
    selectedKeys,
    selectedPostId,
    setSelectedPostId,
    view,
  };
}
