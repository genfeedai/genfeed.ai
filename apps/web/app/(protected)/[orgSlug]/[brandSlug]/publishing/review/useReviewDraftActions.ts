import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import type { ITurboRunSummary } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import {
  type TurboRunActionRequest,
  TurboRunsService,
} from '@services/turbo/turbo-runs.service';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { useRefreshApprovalsCount } from '@/components/shell/use-approvals-count';
import { captureWorkspaceShellApproval } from '@/lib/workspace-shell/workspace-shell-telemetry';
import { isReadyToReview } from './components/review-state';

export const REVIEW_RUNS_QUERY_KEY = 'review-batches';
export const REVIEW_RUN_QUERY_KEY = 'review-batch';

/** Every change a reviewer makes to generated drafts, saved on the server. */
export function useReviewDraftActions() {
  const { openConfirm } = useConfirmModal();
  const translate = useTranslations('pages.publishing.review');
  const notifications = useMemo(() => NotificationsService.getInstance(), []);
  const queryClient = useQueryClient();
  const refreshApprovalsCount = useRefreshApprovalsCount();
  const getTurboRunsService = useAuthedService((token: string) =>
    TurboRunsService.getInstance(token),
  );
  const [isActioning, setIsActioning] = useState(false);

  /** The answer to a change holds the whole batch, so nothing reloads. */
  const storeRun = useCallback(
    (run: ITurboRunSummary) => {
      queryClient.setQueryData([REVIEW_RUN_QUERY_KEY, run.id], run);
      queryClient.setQueriesData<ITurboRunSummary[]>(
        { queryKey: [REVIEW_RUNS_QUERY_KEY] },
        (runs) =>
          runs?.map((current) => (current.id === run.id ? run : current)),
      );
      refreshApprovalsCount();
    },
    [queryClient, refreshApprovalsCount],
  );

  const reportFailure = useCallback(
    (error: unknown, action: string, onOpenPiece?: () => void) => {
      logger.error(`Review ${action} failed`, error);
      notifications.error(
        getJsonApiErrorMessage(error, translate('inbox.decisionFailed')),
        onOpenPiece && {
          actionLabel: translate('undo.openPiece'),
          onAction: onOpenPiece,
        },
      );
    },
    [notifications, translate],
  );

  const decideDrafts = useCallback(
    async (
      runId: string,
      request: TurboRunActionRequest,
      /** Offered when the save fails: the reviewer has moved on by then. */
      onOpenPiece?: () => void,
    ): Promise<boolean> => {
      const { action } = request;
      const capture = (outcome: 'failure' | 'success') => {
        if (action === 'request_changes') return;
        captureWorkspaceShellApproval({
          action,
          integrity: 'not_applicable',
          outcome,
        });
      };
      try {
        const service = await getTurboRunsService();
        storeRun(await service.itemAction(runId, request));
        capture('success');
        return true;
      } catch (error) {
        capture('failure');
        reportFailure(error, action, onOpenPiece);
        return false;
      }
    },
    [getTurboRunsService, reportFailure, storeRun],
  );

  const assignDraft = useCallback(
    async (runId: string, itemId: string, assigneeId: string | null) => {
      setIsActioning(true);
      try {
        const service = await getTurboRunsService();
        storeRun(
          assigneeId === null
            ? await service.unassignItem(runId, itemId)
            : await service.assignItem(runId, itemId, assigneeId),
        );
      } catch (error) {
        reportFailure(error, 'assignment');
      } finally {
        setIsActioning(false);
      }
    },
    [getTurboRunsService, reportFailure, storeRun],
  );

  const discardRun = useCallback(
    async (run: ITurboRunSummary, onDiscarded: () => void) => {
      setIsActioning(true);
      let rejectedRun: ITurboRunSummary | null = null;
      try {
        const service = await getTurboRunsService();
        const itemIds = (run.items ?? [])
          .filter(isReadyToReview)
          .map((item) => item.id);
        if (itemIds.length > 0) {
          rejectedRun = await service.itemAction(run.id, {
            action: 'reject',
            feedback: 'Review batch discarded.',
            itemIds,
          });
        }
        storeRun(await service.cancelTurboRun(run.id));
        onDiscarded();
        notifications.success(translate('discard.done'));
      } catch (error) {
        logger.error('Discard review batch failed', error);
        if (rejectedRun) {
          storeRun(rejectedRun);
          notifications.warning(translate('discard.partial'));
        } else {
          notifications.error(translate('discard.failed'));
        }
      } finally {
        setIsActioning(false);
      }
    },
    [getTurboRunsService, notifications, storeRun, translate],
  );

  const confirmDiscard = useCallback(
    (run: ITurboRunSummary, onDiscarded: () => void) => {
      openConfirm({
        confirmLabel: translate('queue.discardBatch'),
        isError: true,
        label: translate('discard.title'),
        message: translate('discard.message'),
        onConfirm: () => discardRun(run, onDiscarded),
      });
    },
    [discardRun, openConfirm, translate],
  );

  return { assignDraft, confirmDiscard, decideDrafts, isActioning };
}
