import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { ReleaseStatus } from '@genfeedai/contracts';
import type { IReleaseGroup } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { ReleaseGroupsService } from '@services/content/release-groups.service';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { CredentialsService } from '@services/organization/credentials.service';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import {
  publishingBoardColumn,
  publishingBoardDropRefusal,
  publishingBoardSlotRefusal,
} from '@/features/posts/board/publishing-content-board.helpers';
import type {
  PublishingBoardColumnId,
  PublishingBoardMovesOptions,
} from '@/features/posts/props/publishing-content-board.props';
import { useReleasePendingActions } from '@/features/posts/release/use-release-pending-actions';
import { CALENDAR_REPUBLISH_ACTION } from '@/features/posts/shared/calendar-republish-dialog';
import {
  isReleaseDragConfirmRequired,
  releaseScheduledInstant,
} from '@/features/posts/shared/release-status.helpers';

const SCHEDULE_MOVE_ACTION = 'board-schedule-move';
const SCHEDULE_NEXT_SLOT_ACTION = 'board-schedule-next-slot';
const CANCEL_ACTION = 'board-cancel';

type ReleaseChange = (release: IReleaseGroup) => Promise<IReleaseGroup | null>;

interface PendingRepublish {
  release: IReleaseGroup;
  scheduledDate: string;
}

/**
 * Everything the board changes itself: dropping a card on Scheduled, and the
 * selection bar's next free slot and cancel. Only a release can move; an
 * article or a newsletter has no channel to schedule.
 */
export function usePublishingBoardMoves({
  items,
  onReleaseChanged,
}: PublishingBoardMovesOptions) {
  const translate = useTranslations('pages.posts.board');
  const { openConfirm } = useConfirmModal();
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );
  const getReleaseGroupsService = useAuthedService((token: string) =>
    ReleaseGroupsService.getInstance(token),
  );
  const getCredentialsService = useAuthedService((token: string) =>
    CredentialsService.getInstance(token),
  );
  const { inFlightReleaseIds, pendingActions, setPendingAction } =
    useReleasePendingActions();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [pendingRepublish, setPendingRepublish] =
    useState<PendingRepublish | null>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // A filter or a delete can take a selected post off the board; the bar only
  // counts and changes the ones still on it.
  const selectedReleases = items.flatMap((item) =>
    item.release && selectedIds.has(item.id) ? [item.release] : [],
  );

  const reportFailure = (error: unknown) => {
    logger.error('Failed to update a release from the board', error);
    notificationsService.error(
      getJsonApiErrorMessage(error, translate('saveError')),
    );
  };

  /**
   * Applies one change to each release in turn: one failure stops only itself.
   * The releases are locked before the services are asked for, so a second
   * click cannot start the same change. False when nothing could start.
   */
  const changeReleases = async (
    releases: IReleaseGroup[],
    action: string,
    prepare: () => Promise<ReleaseChange>,
  ): Promise<boolean> => {
    const idle = releases.filter(({ id }) => !inFlightReleaseIds.has(id));
    const unlock = ({ id }: IReleaseGroup) => {
      inFlightReleaseIds.delete(id);
      setPendingAction(id, null);
    };
    for (const { id } of idle) {
      inFlightReleaseIds.add(id);
      setPendingAction(id, action);
    }
    try {
      const change = await prepare();
      for (const release of idle) {
        try {
          const updated = await change(release);
          if (updated) {
            await onReleaseChanged(release.id, updated);
          }
        } catch (error) {
          reportFailure(error);
        }
        unlock(release);
      }
      return true;
    } catch (error) {
      reportFailure(error);
      return false;
    } finally {
      idle.forEach(unlock);
    }
  };

  const drop = (column: PublishingBoardColumnId) => {
    const item = items.find(({ id }) => id === draggingId);
    setDraggingId(null);
    if (!item?.release || publishingBoardColumn(item) === column) {
      return;
    }
    const { release } = item;
    // Every other column is an outcome or a review decision, never a move.
    if (column !== 'scheduled') {
      notificationsService.error(translate('dropRefused'));
      return;
    }
    const refusal = publishingBoardDropRefusal(item);
    const scheduledDate = releaseScheduledInstant(release);
    if (refusal || !scheduledDate) {
      notificationsService.error(translate(refusal ?? 'dropMissingSchedule'));
      return;
    }
    if (isReleaseDragConfirmRequired(release)) {
      setPendingRepublish({ release, scheduledDate });
      return;
    }
    void changeReleases([release], SCHEDULE_MOVE_ACTION, async () => {
      const service = await getReleaseGroupsService();
      // A date alone moves nothing: the status is what schedules a draft.
      return ({ id }) =>
        service.update(id, { scheduledDate, status: ReleaseStatus.SCHEDULED });
    });
  };

  const confirmRepublish = async () => {
    if (!pendingRepublish) {
      return;
    }
    const { release, scheduledDate } = pendingRepublish;
    await changeReleases([release], CALENDAR_REPUBLISH_ACTION, async () => {
      const service = await getReleaseGroupsService();
      return ({ id }) => service.republishAt(id, scheduledDate);
    });
    setPendingRepublish(null);
  };

  const changeSelected = async (
    action: string,
    prepare: () => Promise<ReleaseChange>,
  ) => {
    if (await changeReleases(selectedReleases, action, prepare)) {
      setSelectedIds(new Set());
    }
  };

  const scheduleSelectedAtNextSlot = () =>
    changeSelected(SCHEDULE_NEXT_SLOT_ACTION, async () => {
      const [credentialsService, releaseGroupsService] = await Promise.all([
        getCredentialsService(),
        getReleaseGroupsService(),
      ]);
      return async (release) => {
        const item = items.find(({ id }) => id === release.id);
        const refusal = item ? publishingBoardSlotRefusal(item) : 'dropBlocked';
        if (refusal) {
          notificationsService.error(translate(refusal));
          return null;
        }
        const credentialId = release.targets?.[0]?.credentialId;
        const slot = credentialId
          ? await credentialsService.findNextSlot(credentialId)
          : null;
        if (!slot?.found || !slot.instant) {
          notificationsService.error(translate('bulk.scheduleNextSlotError'));
          return null;
        }
        return releaseGroupsService.update(release.id, {
          scheduledDate: slot.instant,
          // The API restores a failed post itself, but only for a new date
          // sent on its own.
          ...(release.status === ReleaseStatus.FAILED
            ? {}
            : { status: ReleaseStatus.SCHEDULED }),
        });
      };
    });

  const cancelSelected = () => {
    const count = selectedReleases.length;
    openConfirm({
      cancelLabel: translate('bulk.cancelKeep', { count }),
      confirmLabel: translate('bulk.cancelConfirm', { count }),
      isError: true,
      label: translate('bulk.cancelTitle', { count }),
      message: translate('bulk.cancelMessage', { count }),
      onConfirm: () =>
        changeSelected(CANCEL_ACTION, async () => {
          const service = await getReleaseGroupsService();
          return ({ id }) => service.cancel(id);
        }),
    });
  };

  const toggleSelected = (itemId: string) =>
    setSelectedIds((current) => {
      const next = new Set(current);
      if (!next.delete(itemId)) {
        next.add(itemId);
      }
      return next;
    });

  return {
    cancelRepublish: () => setPendingRepublish(null),
    cancelSelected,
    clearSelection: () => setSelectedIds(new Set()),
    confirmRepublish,
    drop,
    endDrag: () => setDraggingId(null),
    isBusy: pendingActions.size > 0,
    /** Dropping the dragged card here schedules it, so the column lights up. */
    canDropOn: (column: PublishingBoardColumnId) => {
      const item = items.find(({ id }) => id === draggingId);
      return (
        column === 'scheduled' &&
        item !== undefined &&
        publishingBoardColumn(item) !== column &&
        publishingBoardDropRefusal(item) === null
      );
    },
    draggingId,
    isRepublishOpen: pendingRepublish !== null,
    republishAction: pendingRepublish
      ? (pendingActions.get(pendingRepublish.release.id) ?? null)
      : null,
    scheduleSelectedAtNextSlot,
    selectedCount: selectedReleases.length,
    selectedIds,
    startDrag: setDraggingId,
    toggleSelected,
  };
}
