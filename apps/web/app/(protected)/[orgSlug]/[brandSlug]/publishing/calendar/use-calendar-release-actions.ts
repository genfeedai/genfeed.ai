import {
  formatPlatformLabel,
  PostRepurposeMode,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { createPublishingApprovalsRoute } from '@genfeedai/contracts/constants';
import { logger } from '@services/core/logger.service';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { CalendarReleaseActionsOptions } from '@/features/posts/props/content-calendar-controller.props';
import type { ContentCalendarItem } from '@/features/posts/props/content-calendar-page.props';
import {
  RELEASE_CAMPAIGN_ACTION,
  RELEASE_RESCHEDULE_ACTION,
  targetRescheduleAction,
  targetRetryAction,
} from '@/features/posts/release/release-actions';
import {
  createReleaseMutationRunner,
  mutationErrorMessage,
} from '@/features/posts/release/release-mutation-runner';
import { useReleasePendingActions } from '@/features/posts/release/use-release-pending-actions';
import {
  CALENDAR_MOVE_ACTION,
  CALENDAR_REPUBLISH_ACTION,
} from '@/features/posts/shared/calendar-republish-dialog';
import {
  isReleaseDragConfirmRequired,
  releaseTargets,
} from '@/features/posts/shared/release-status.helpers';
import type { CalendarEventDrop } from '@/props/components/calendar.props';
import type { PendingCalendarDrop } from '@/props/publisher/release-calendar.props';
import { writeCalendarPostId } from './calendar-selection-url';

export function useCalendarReleaseActions({
  campaignId,
  initialSelectedReleaseId = null,
  releases,
  setReleases,
  getReleaseGroupsService,
  getPostsService,
  notificationsService,
  openPostRepurposeModal,
  push,
  href,
}: CalendarReleaseActionsOptions) {
  const [selectedReleaseId, setSelectedId] = useState<string | null>(
    initialSelectedReleaseId,
  );
  // Opening or closing a post is the only thing that moves the address bar.
  const setSelectedReleaseId = useCallback((releaseId: string | null) => {
    setSelectedId(releaseId);
    writeCalendarPostId(releaseId);
  }, []);
  const { inFlightReleaseIds, pendingActions, setPendingAction } =
    useReleasePendingActions();
  const [pendingDrop, setPendingDrop] = useState<PendingCalendarDrop | null>(
    null,
  );
  const pendingDropRef = useRef<PendingCalendarDrop | null>(null);
  pendingDropRef.current = pendingDrop;
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const selectedRelease = useMemo(
    () => releases.find((release) => release.id === selectedReleaseId) ?? null,
    [releases, selectedReleaseId],
  );

  /**
   * Every schedule mutation shares one path: apply the server's response, or
   * undo whatever the UI already showed and surface the failure. `revert` is the
   * calendar's own undo for a drag; a failed optimistic move puts back only
   * that release's previous value.
   * The apply-or-revert path itself is shared with the rail list's drawer via
   * `createReleaseMutationRunner` — only `onSuccess` differs here.
   */
  const runMutation = useMemo(
    () =>
      createReleaseMutationRunner({
        getReleaseGroupsService,
        inFlightReleaseIds,
        notificationsService,
        onSuccess: (updated) => {
          setReleases((current) => {
            // A campaign calendar lists only its own campaign: a release moved
            // to another campaign leaves it.
            if (campaignId && updated.campaignId !== campaignId) {
              return current.filter((release) => release.id !== updated.id);
            }
            const exists = current.some((release) => release.id === updated.id);
            if (exists) {
              return current.map((release) =>
                release.id === updated.id ? updated : release,
              );
            }
            return [...current, updated];
          });
        },
        setDrawerError,
        setPendingAction,
      }),
    [
      campaignId,
      getReleaseGroupsService,
      inFlightReleaseIds,
      notificationsService,
      setPendingAction,
      setReleases,
    ],
  );

  const handleEventDrop = useCallback(
    (change: CalendarEventDrop<ContentCalendarItem>) => {
      if (change.item.itemType !== 'release') {
        change.revert();
        return;
      }

      if (pendingDropRef.current) {
        change.revert();
        return;
      }

      if (!Number.isFinite(change.start.getTime())) {
        change.revert();
        notificationsService.error('That drop time is not a valid schedule.');
        return;
      }

      const { release } = change.item;
      const scheduledDate = change.start.toISOString();

      if (inFlightReleaseIds.has(release.id)) {
        change.revert();
        return;
      }

      if (isReleaseDragConfirmRequired(release)) {
        setPendingDrop({
          release,
          revert: change.revert,
          scheduledDate,
        });
        return;
      }

      const previousScheduledAt = release.scheduledAt;

      // Optimistic: the event is already in its new slot, so the list has to
      // agree before the request resolves or the drawer contradicts the grid.
      setReleases((current) =>
        current.map((entry) =>
          entry.id === release.id
            ? { ...entry, scheduledAt: scheduledDate }
            : entry,
        ),
      );

      void runMutation(
        RELEASE_RESCHEDULE_ACTION,
        release.id,
        (service) => service.update(release.id, { scheduledDate }),
        () => {
          change.revert();
          setReleases((current) =>
            current.map((entry) =>
              entry.id === release.id
                ? { ...entry, scheduledAt: previousScheduledAt }
                : entry,
            ),
          );
        },
      );
    },
    [inFlightReleaseIds, notificationsService, runMutation, setReleases],
  );

  const clearPendingDrop = useCallback((shouldRevert: boolean) => {
    setPendingDrop((current) => {
      if (shouldRevert) {
        current?.revert();
      }
      return null;
    });
  }, []);

  const handleCancelPendingDrop = useCallback(() => {
    clearPendingDrop(true);
  }, [clearPendingDrop]);

  const handleCardOnlyDrop = useCallback(() => {
    if (!pendingDrop) {
      return;
    }

    const { release, revert, scheduledDate } = pendingDrop;
    if (inFlightReleaseIds.has(release.id)) {
      return;
    }

    void (async () => {
      await runMutation(
        CALENDAR_MOVE_ACTION,
        release.id,
        (service) => service.moveCalendarPlacement(release.id, scheduledDate),
        revert,
      );
      setPendingDrop(null);
    })();
  }, [inFlightReleaseIds, pendingDrop, runMutation]);

  const handleRepublishDrop = useCallback(() => {
    if (!pendingDrop) {
      return;
    }

    const { release, revert, scheduledDate } = pendingDrop;
    if (inFlightReleaseIds.has(release.id)) {
      return;
    }

    void (async () => {
      await runMutation(
        CALENDAR_REPUBLISH_ACTION,
        release.id,
        (service) => service.republishAt(release.id, scheduledDate),
        revert,
      );
      setPendingDrop(null);
    })();
  }, [inFlightReleaseIds, pendingDrop, runMutation]);

  const handleRescheduleRelease = useCallback(
    (scheduledDate: string) => {
      if (!selectedReleaseId) {
        return;
      }

      void runMutation(
        RELEASE_RESCHEDULE_ACTION,
        selectedReleaseId,
        (service) => service.update(selectedReleaseId, { scheduledDate }),
      );
    },
    [runMutation, selectedReleaseId],
  );

  const handleChangeCampaign = useCallback(
    (campaignId: string | null) => {
      if (!selectedReleaseId) {
        return;
      }

      void runMutation(RELEASE_CAMPAIGN_ACTION, selectedReleaseId, (service) =>
        service.update(selectedReleaseId, { campaignId }),
      );
    },
    [runMutation, selectedReleaseId],
  );

  const handleRescheduleTarget = useCallback(
    (targetId: string, scheduledDate: string) => {
      if (!selectedReleaseId) {
        return;
      }

      void runMutation(
        targetRescheduleAction(targetId),
        selectedReleaseId,
        (service) =>
          service.updateTarget(selectedReleaseId, targetId, { scheduledDate }),
      );
    },
    [runMutation, selectedReleaseId],
  );

  /**
   * A manual retry is expressed as moving a failed target back to `scheduled`.
   * The API turns that transition into a fresh publish attempt — there is no
   * separate retry endpoint to call.
   */
  /**
   * "Add channel → adapt content" (#2588): repurpose the release's first
   * channel target into a draft target for another platform. Deterministic
   * mode keeps the drawer open on the refreshed release; agent mode navigates
   * to the review queue where the rewritten draft lands.
   */
  const handleAddChannel = useCallback(() => {
    const sourceTarget = releaseTargets(selectedRelease)[0];
    if (!selectedRelease || !sourceTarget) {
      return;
    }

    openPostRepurposeModal(
      {
        id: sourceTarget.id,
        label: selectedRelease.title,
        platform: sourceTarget.platform,
      },
      async (platform, mode) => {
        try {
          const postsService = await getPostsService();
          const draft = await postsService.repurpose(sourceTarget.id, {
            mode,
            platform,
          });

          if (mode === PostRepurposeMode.AGENT) {
            notificationsService.success(
              'Rewritten draft sent to the review queue',
            );
            push(
              href(
                createPublishingApprovalsRoute({
                  run: draft.reviewTurboRunId,
                  filter: draft.reviewTurboRunId ? 'ready' : undefined,
                }),
              ),
            );
            return;
          }

          notificationsService.success(
            `Draft target added for ${formatPlatformLabel(platform) ?? platform}`,
          );
          const releaseGroupsService = await getReleaseGroupsService();
          const updated = await releaseGroupsService.getOne(selectedRelease.id);
          setReleases((current) =>
            current.map((release) =>
              release.id === updated.id ? updated : release,
            ),
          );
        } catch (error) {
          const message = mutationErrorMessage(error);
          logger.error('Failed to repurpose release target', error);
          notificationsService.error(message);
          throw error;
        }
      },
    );
  }, [
    selectedRelease,
    openPostRepurposeModal,
    getPostsService,
    getReleaseGroupsService,
    notificationsService,
    push,
    href,
    setReleases,
  ]);

  const handleRetryTarget = useCallback(
    (targetId: string) => {
      if (!selectedReleaseId) {
        return;
      }

      void runMutation(
        targetRetryAction(targetId),
        selectedReleaseId,
        (service) =>
          service.updateTarget(selectedReleaseId, targetId, {
            executionState: TargetExecutionState.SCHEDULED,
          }),
      );
    },
    [runMutation, selectedReleaseId],
  );

  const handleResumeRelease = useCallback(() => {
    if (!selectedReleaseId) {
      return;
    }
    void runMutation('release:resume', selectedReleaseId, (service) =>
      service.resume(selectedReleaseId),
    );
  }, [runMutation, selectedReleaseId]);

  // The drawer shows the selected release's own action; the republish dialog
  // shows the dropped release's. Another release's request is neither.
  const pendingAction = selectedReleaseId
    ? (pendingActions.get(selectedReleaseId) ?? null)
    : null;
  const pendingDropAction = pendingDrop
    ? (pendingActions.get(pendingDrop.release.id) ?? null)
    : null;

  return {
    selectedRelease,
    setSelectedReleaseId,
    pendingAction,
    pendingDropAction,
    pendingDrop,
    drawerError,
    setDrawerError,
    handleEventDrop,
    handleCancelPendingDrop,
    handleCardOnlyDrop,
    handleRepublishDrop,
    handleChangeCampaign,
    handleRescheduleRelease,
    handleRescheduleTarget,
    handleRetryTarget,
    handleResumeRelease,
    handleAddChannel,
  };
}
