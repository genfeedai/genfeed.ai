import { usePostsLayout } from '@contexts/posts/posts-layout-context';
import {
  ButtonSize,
  ButtonVariant,
  PageScope,
  TurboRunStatus,
} from '@genfeedai/contracts';
import type { ITurboRunSummary } from '@genfeedai/contracts/interfaces';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import SearchField from '@ui/content/search-field/SearchField';
import Loading from '@ui/loading/default/Loading';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { ClipboardCheck, Trash2, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useEffectEvent, useMemo } from 'react';
import PostDetailPanel from '@/features/posts/detail/PostDetailPanel';
import type { ReviewQueueViewProps } from '@/features/posts/props/review-queue-view.props';
import { useReviewAgentContext } from '../useReviewAgentContext';
import PublishApprovalHistorySection from './PublishApprovalHistorySection';
import ReviewCards from './ReviewCards';
import ReviewFilterMenu from './ReviewFilterMenu';
import ReviewFocus from './ReviewFocus';
import ReviewRewriteProgress from './ReviewRewriteProgress';
import ReviewRuleRewrite from './ReviewRuleRewrite';
import ReviewUndoBar from './ReviewUndoBar';
import { getPieceKey } from './review-piece.helpers';

export function getTurboRunOptionLabel(
  turboRun: ITurboRunSummary,
  translate: ReturnType<typeof useTranslations>,
): string {
  const shortId = turboRun.id.slice(-6);
  const status =
    typeof turboRun.status === 'string' && turboRun.status.trim()
      ? Object.values(TurboRunStatus).some((value) => value === turboRun.status)
        ? translate(`queue.batchStatus.${turboRun.status}`)
        : turboRun.status.replaceAll('_', ' ').toLowerCase()
      : '';
  return translate(
    status ? 'queue.batchOptionWithStatus' : 'queue.batchOption',
    { id: shortId, count: turboRun.totalCount, status },
  );
}

/**
 * The Approvals page: one piece in full, or every piece as a card. The publish
 * layout owns the page chrome; search, filters and the view switch register
 * into it through `PostsLayoutContext`.
 */
export default function ReviewQueueView({
  history,
  onClosePostDetail,
  onRefresh,
  onSearchChange,
  queue,
  search,
  selectedPostId,
}: ReviewQueueViewProps) {
  const {
    setFiltersNode,
    setIsRefreshing,
    setLeadingNode,
    setRefresh,
    setViewToggleNode,
  } = usePostsLayout();
  const translate = useTranslations('pages.publishing.review');
  const { activePiece, approvals, batches, turboRunId, filters, pieces, view } =
    queue;
  useReviewAgentContext(
    activePiece?.kind === 'draft' ? activePiece.item : null,
  );

  const batchOptions = useMemo(
    () =>
      batches.map((run) => ({
        label: getTurboRunOptionLabel(run, translate),
        value: run.id,
      })),
    [batches, translate],
  );
  const position = activePiece
    ? pieces.findIndex(
        (piece) => getPieceKey(piece) === getPieceKey(activePiece),
      ) + 1
    : 0;
  const isSearching = search.trim() !== '';

  // use-effect-audit: ignore registers the page refresh handler with the shell
  useEffect(() => {
    setRefresh(() => onRefresh);
    return () => {
      setRefresh(() => () => undefined);
    };
  }, [onRefresh, setRefresh]);

  // use-effect-audit: ignore reports the refresh state to the page shell
  useEffect(() => {
    setIsRefreshing(queue.isRefreshing);
  }, [queue.isRefreshing, setIsRefreshing]);

  const { filterCounts } = queue;
  const { onSourceFilterChange, sourceFilters } = approvals;
  const handleBatchChange = useEffectEvent(queue.onBatchChange);
  const handleFilterChange = useEffectEvent(queue.onFilterChange);
  // use-effect-audit: ignore registers the toolbar nodes with the page shell
  useEffect(() => {
    setLeadingNode(
      <SearchField
        ariaLabel={translate('queue.search')}
        onSearch={onSearchChange}
        placeholder={translate('queue.search')}
        value={search}
      >
        <ReviewFilterMenu
          activeFilters={filters}
          activeSources={sourceFilters}
          activeTurboRunId={turboRunId}
          filterCounts={filterCounts}
          isAttached
          onFilterChange={(next) => handleFilterChange(next)}
          onSourceChange={onSourceFilterChange}
          onTurboRunChange={(next) => handleBatchChange(next)}
          turboRunOptions={batchOptions}
        />
      </SearchField>,
    );
    return () => setLeadingNode(null);
  }, [
    turboRunId,
    batchOptions,
    filterCounts,
    filters,
    onSearchChange,
    onSourceFilterChange,
    search,
    setLeadingNode,
    sourceFilters,
    translate,
  ]);

  const { canDiscardBatch, held, isActioning, isSavingDecision } = queue;
  const handleDiscard = useEffectEvent(queue.onDiscardBatch);
  const handleViewChange = useEffectEvent(queue.onViewChange);
  // use-effect-audit: ignore registers the toolbar nodes with the page shell
  useEffect(() => {
    setFiltersNode(
      canDiscardBatch ? (
        <Button
          className="shrink-0"
          icon={<Trash2 className="size-3.5" />}
          isDisabled={isActioning || isSavingDecision}
          label={translate('queue.discardBatch')}
          onClick={() => handleDiscard()}
          size={ButtonSize.SM}
          variant={ButtonVariant.DESTRUCTIVE}
          withWrapper={false}
        />
      ) : null,
    );
    setViewToggleNode(
      <div className="flex items-center gap-3">
        {position > 0 ? (
          <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
            {translate('queue.position', { position, total: pieces.length })}
          </span>
        ) : null}
        {/* ui-guard-allow:view-tabs -- the product owner approved this switch for Approvals */}
        <SegmentedControl
          ariaLabel={translate('queue.view')}
          onValueChange={(next) => handleViewChange(next)}
          options={[
            { label: translate('queue.viewOne'), value: 'one' },
            { label: translate('queue.viewAll'), value: 'all' },
          ]}
          value={view}
        />
      </div>,
    );
    return () => {
      setFiltersNode(null);
      setViewToggleNode(null);
    };
  }, [
    canDiscardBatch,
    isActioning,
    isSavingDecision,
    pieces.length,
    position,
    setFiltersNode,
    setViewToggleNode,
    translate,
    view,
  ]);

  if (queue.isLoading) {
    return <Loading />;
  }

  const hasNarrowedSources = sourceFilters.length > 0;
  const emptyState =
    queue.error !== null ? (
      <EmptyState
        className="mx-auto max-w-xl"
        description={getJsonApiErrorMessage(
          queue.error,
          translate('queue.invalidResponse'),
        )}
        icon={TriangleAlert}
        surface="card"
        title={translate('queue.loadFailed')}
      />
    ) : isSearching ? (
      <EmptyState
        className="mx-auto max-w-xl"
        description={translate('queue.emptySearchDescription')}
        icon={ClipboardCheck}
        surface="card"
        title={translate('queue.emptySearchTitle')}
      />
    ) : hasNarrowedSources ? (
      <EmptyState
        className="mx-auto max-w-xl"
        description={translate('inbox.emptyFilteredDescription')}
        icon={ClipboardCheck}
        surface="card"
        title={translate('inbox.emptyFilteredTitle')}
      />
    ) : (
      <EmptyState
        action={
          filters.length > 0
            ? {
                label: translate('queue.showAllStatuses'),
                onClick: () => queue.onFilterChange([]),
                variant: ButtonVariant.SECONDARY,
              }
            : undefined
        }
        className="mx-auto max-w-xl"
        description={translate('queue.emptyDescription')}
        icon={ClipboardCheck}
        surface="card"
        title={translate('queue.emptyTitle')}
      />
    );

  return (
    <div className="flex min-h-full flex-1 flex-col gap-4" ref={queue.pageRef}>
      {queue.isLinkedPieceMissing ? (
        <InlineMessage tone="muted">
          {translate('inbox.highlightMissing')}
        </InlineMessage>
      ) : null}
      {queue.error !== null && pieces.length > 0 ? (
        <InlineMessage tone="error">
          {translate('queue.loadFailed')}
        </InlineMessage>
      ) : null}
      {queue.rewriteProgress ? (
        <ReviewRewriteProgress {...queue.rewriteProgress} />
      ) : null}
      <ReviewRuleRewrite />

      {activePiece ? (
        <ReviewFocus
          isPostDetailOpen={selectedPostId !== null}
          piece={activePiece}
          queue={queue}
        />
      ) : (
        <>
          {pieces.length > 0 ? <ReviewCards queue={queue} /> : emptyState}
          <PublishApprovalHistorySection
            error={history.error}
            items={history.items}
          />
          {held ? (
            <div className="sticky bottom-0 z-30 mt-auto border-t border-border bg-background pt-3">
              <ReviewUndoBar held={held} onUndo={queue.onUndo} />
            </div>
          ) : null}
        </>
      )}

      <PostDetailPanel
        onClose={onClosePostDetail}
        postId={selectedPostId}
        scope={PageScope.PUBLISHING}
      />
    </div>
  );
}
