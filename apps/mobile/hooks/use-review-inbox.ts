import {
  buildReviewInboxItemId,
  type IReviewInboxDecisionRequest,
  type IReviewInboxDecisionResult,
  type IReviewInboxItem,
  type IScheduledReleaseBatchReview,
  type ReviewInboxDecision,
} from '@genfeedai/contracts/interfaces';
import { useCallback, useState } from 'react';
import {
  useAsyncAction,
  useAsyncItem,
  useAsyncList,
} from '@/hooks/use-async-data';
import { loadRequestScope } from '@/services/api/request-scope';
import { reviewInboxService } from '@/services/api/review-inbox.service';
import { notificationsService } from '@/services/notifications.service';

const DECISION_ERROR = 'The decision could not be saved.';

async function saveDecision(
  token: string,
  request: IReviewInboxDecisionRequest,
): Promise<IReviewInboxDecisionResult> {
  const result = await reviewInboxService.decide(token, request);
  // A first review is when "tell me about the next one" makes sense.
  void notificationsService.offerPush(token);
  return result;
}

async function fetchPending(
  token: string,
): Promise<{ data: IReviewInboxItem[] }> {
  const scope = await loadRequestScope(token);
  return reviewInboxService.findPending(token, scope);
}

export function useReviewInbox() {
  const list = useAsyncList<IReviewInboxItem>(fetchPending, 'review items');
  const action = useAsyncAction<IReviewInboxDecisionResult>();
  const [pendingItemId, setPendingItemId] = useState<string | null>(null);
  const { refresh } = list;
  const { execute } = action;

  const decide = useCallback(
    async (itemId: string, decision: ReviewInboxDecision) => {
      setPendingItemId(itemId);
      const result = await execute(
        (token) => saveDecision(token, { decision, itemId }),
        DECISION_ERROR,
      );
      // A failed decision may still have been saved, or the item may have been
      // resolved by someone else, so the list is read again either way.
      await refresh();
      setPendingItemId(null);
      return result;
    },
    [execute, refresh],
  );

  return {
    decide,
    decisionError: action.error,
    error: list.error,
    isLoading: list.isLoading,
    isRefreshing: list.isRefreshing,
    items: list.data,
    pendingItemId,
    refresh,
  };
}

export function useReviewBatch(approvalId: string | null) {
  const batch = useAsyncItem<IScheduledReleaseBatchReview>(
    reviewInboxService.findBatch,
    approvalId,
    'batch',
  );
  const action = useAsyncAction<IReviewInboxDecisionResult>();
  const { refetch } = batch;
  const { execute } = action;

  const decide = useCallback(
    async (decision: ReviewInboxDecision, excludedIndexes: number[]) => {
      if (!approvalId) {
        return null;
      }

      const itemId = buildReviewInboxItemId({
        approvalId,
        kind: 'mcp_approval',
      });
      const result = await execute(
        (token) =>
          saveDecision(token, {
            decision,
            excludedIndexes,
            itemId,
          }),
        DECISION_ERROR,
      );
      await refetch();
      return result;
    },
    [approvalId, execute, refetch],
  );

  return {
    batch: batch.data,
    decide,
    decisionError: action.error,
    error: batch.error,
    isLoading: batch.isLoading,
    isSubmitting: action.isSubmitting,
    refetch,
  };
}
