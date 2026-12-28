'use client';

import { Suspense, useCallback, useState } from 'react';
import ReviewQueueView from './components/ReviewQueueView';
import { usePublishApprovalHistory } from './usePublishApprovalHistory';
import { useReviewInboxApprovals } from './useReviewInboxApprovals';
import { useReviewQueueContent } from './useReviewQueueContent';

function ReviewQueueContentContent() {
  const [search, setSearch] = useState('');
  const approvals = useReviewInboxApprovals(search);
  const { selectedPostId, setSelectedPostId, ...queue } = useReviewQueueContent(
    search,
    approvals,
  );
  const history = usePublishApprovalHistory();
  const { refresh: refreshQueue } = queue;
  const { refresh: refreshApprovals } = approvals;
  const { refresh: refreshHistory } = history;
  // The shell re-registers its refresh handler whenever this identity changes,
  // so a fresh arrow per render would churn the shell on every re-render.
  const handleRefresh = useCallback(async () => {
    await Promise.all([refreshQueue(), refreshApprovals(), refreshHistory()]);
  }, [refreshQueue, refreshApprovals, refreshHistory]);

  return (
    <ReviewQueueView
      history={history}
      onClosePostDetail={() => setSelectedPostId(null)}
      onRefresh={handleRefresh}
      onSearchChange={setSearch}
      queue={queue}
      search={search}
      selectedPostId={selectedPostId}
    />
  );
}

export default function ReviewQueueContent() {
  return (
    <Suspense fallback={null}>
      <ReviewQueueContentContent />
    </Suspense>
  );
}
