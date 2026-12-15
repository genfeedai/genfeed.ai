'use client';

import Loading from '@ui/loading/default/Loading';
import { Suspense, useCallback, useState } from 'react';
import PublishApprovalHistorySection from './components/PublishApprovalHistorySection';
import ReviewQueueView from './components/ReviewQueueView';
import { usePublishApprovalHistory } from './usePublishApprovalHistory';
import { useReviewInboxApprovals } from './useReviewInboxApprovals';
import { useReviewQueueContent } from './useReviewQueueContent';

function ReviewQueueContentContent() {
  const [search, setSearch] = useState('');
  const {
    activeFilters,
    activeItem,
    activeTurboRun,
    activeTurboRunError,
    activeTurboRunId,
    turboRunList,
    turboRunsError,
    canDiscardTurboRun,
    filterCounts,
    hasInvalidTurboRunPayload,
    isActioning,
    isTurboRunsLoading,
    isTurboRunLoading,
    isRefreshing,
    refreshQueue,
    selectedIds,
    selectedPostId,
    visibleItems,
    handleApproveItem,
    handleAssignItem,
    handleTurboRunChange,
    handleBulkAction,
    handleBulkRewrite,
    isRewriteStarting,
    rewriteProgress,
    rewritingIds,
    handleDiscardTurboRun,
    handleFilterChange,
    handleRequestChanges,
    handleRejectItem,
    handleSelectItem,
    handleToggleSelect,
    handleUnassignItem,
    setSelectedPostId,
  } = useReviewQueueContent(search);
  const approvals = useReviewInboxApprovals(search);
  const { refresh: refreshApprovals } = approvals;
  const history = usePublishApprovalHistory();
  const { refresh: refreshHistory } = history;
  // The shell re-registers its refresh handler whenever this identity changes,
  // so a fresh arrow per render would churn the shell on every re-render.
  const handleRefresh = useCallback(async () => {
    await Promise.all([refreshQueue(), refreshApprovals(), refreshHistory()]);
  }, [refreshQueue, refreshApprovals, refreshHistory]);

  if (isTurboRunsLoading) {
    return <Loading />;
  }

  return (
    <>
      <ReviewQueueView
        activeFilters={activeFilters}
        activeItem={activeItem}
        activeTurboRun={activeTurboRun}
        activeTurboRunError={activeTurboRunError as Error | null}
        activeTurboRunId={activeTurboRunId}
        approvals={approvals}
        turboRunList={turboRunList}
        turboRunsError={turboRunsError as Error | null}
        canDiscardTurboRun={canDiscardTurboRun}
        filterCounts={filterCounts}
        hasInvalidTurboRunPayload={hasInvalidTurboRunPayload}
        isActioning={isActioning}
        isTurboRunLoading={isTurboRunLoading}
        isRefreshing={isRefreshing}
        search={search}
        selectedIds={selectedIds}
        selectedPostId={selectedPostId}
        visibleItems={visibleItems}
        onApprove={handleApproveItem}
        onAssign={handleAssignItem}
        onTurboRunChange={handleTurboRunChange}
        onBulkApprove={() => handleBulkAction('approve')}
        onBulkReject={() => handleBulkAction('reject')}
        onBulkRewrite={handleBulkRewrite}
        isRewriteStarting={isRewriteStarting}
        rewriteProgress={rewriteProgress}
        rewritingIds={rewritingIds}
        onDiscardTurboRun={handleDiscardTurboRun}
        onClosePostDetail={() => setSelectedPostId(null)}
        onFilterChange={handleFilterChange}
        onRefresh={handleRefresh}
        onRequestChanges={handleRequestChanges}
        onSearchChange={setSearch}
        onReject={handleRejectItem}
        onSelectItem={handleSelectItem}
        onToggleSelect={handleToggleSelect}
        onUnassign={handleUnassignItem}
      />
      <PublishApprovalHistorySection
        error={history.error}
        items={history.items}
      />
    </>
  );
}

export default function ReviewQueueContent() {
  return (
    <Suspense fallback={null}>
      <ReviewQueueContentContent />
    </Suspense>
  );
}
