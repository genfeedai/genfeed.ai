import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { useCanApprovePosts } from '@genfeedai/contexts/user/use-can-approve-posts/use-can-approve-posts';
import {
  ButtonSize,
  ButtonVariant,
  CredentialPlatform,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { takesPostApprover } from '@helpers/content/post-review.helper';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { publishRecovery } from '@helpers/publisher/publish-recovery.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import { Button } from '@ui/primitives/button';
import {
  buildSourcePostVariationsHref,
  isSourcePostVariationPlatform,
} from '@utils/url/desktop-loop-url.util';
import {
  ExternalLink,
  Eye,
  Layers,
  RotateCcw,
  Send,
  Trash2,
  Undo2,
  XCircle,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { useConfirmPostRemoval } from '@/features/posts/hooks/use-confirm-post-removal/use-confirm-post-removal';
import type { PublishingContentLibraryItem } from '@/features/posts/library/publishing-content-library.helpers';
import type { PublishingItemActionsOptions } from '@/features/posts/props/publishing-content-board.props';
import {
  canRetryTarget,
  isTargetLive,
} from '@/features/posts/shared/release-status.helpers';

// Posts that never went out can be deleted straight from the row.
const QUICK_DELETE_STATUSES = new Set(['draft', 'cancelled', 'failed']);

/**
 * The actions of one post, shared by the Posts list, the Posts board and the
 * campaign board: open, retry, reopen, publish now, cancel, remix and delete.
 */
export function usePublishingItemActions({
  getPostsService,
  getReleasesService,
  onItemRemoved,
  onOpen,
  pendingAction,
  postsById,
  reconcileItem,
  setPendingAction,
}: PublishingItemActionsOptions) {
  const translate = useTranslations('pages.posts.list.collection');
  const translateUpload = useTranslations('ui.youtubeUploadDeclaration');
  const canApprove = useCanApprovePosts();
  const { href } = useOrgUrl();
  const { openConfirm } = useConfirmModal();
  const confirmPostRemoval = useConfirmPostRemoval();
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );

  const retryItem = async (item: PublishingContentLibraryItem) => {
    setPendingAction(`retry:${item.id}`);
    try {
      if (item.release) {
        const service = await getReleasesService();
        const results = await Promise.allSettled(
          (item.release.targets ?? []).filter(canRetryTarget).map((target) =>
            service.updateTarget(item.id, target.id, {
              executionState: TargetExecutionState.SCHEDULED,
            }),
          ),
        );
        const failure = results.find((result) => result.status === 'rejected');
        if (failure?.status === 'rejected') throw failure.reason;
      } else {
        await (await getPostsService()).retry(item.id);
      }
    } catch (error) {
      notificationsService.error(translate('retryFailed'));
      logger.error('Failed to retry publishing item', error);
    } finally {
      try {
        await reconcileItem(item.id, Boolean(item.release));
      } finally {
        setPendingAction(null);
      }
    }
  };
  const isItemCancelled = (item: PublishingContentLibraryItem) =>
    item.type === 'post' &&
    Boolean(
      item.release?.targets?.some(
        (target) => target.executionState === TargetExecutionState.CANCELLED,
      ),
    );
  // Reopens the same release. It goes back on the calendar when its time is
  // still ahead, otherwise it comes back as a draft.
  const reopenItem = async (
    item: PublishingContentLibraryItem,
    mode: 'schedule' | 'draft',
  ) => {
    if (!item.release) return;
    const releaseId = item.release.id;
    const scheduledAt = item.release.scheduledAt ?? item.scheduledAt;
    const isFuture =
      Boolean(scheduledAt) && Date.parse(scheduledAt ?? '') > Date.now();
    setPendingAction(`reopen:${item.id}`);
    try {
      await (await getReleasesService()).reopen(
        releaseId,
        mode === 'schedule' && isFuture && scheduledAt
          ? scheduledAt
          : undefined,
      );
    } catch (error) {
      notificationsService.error(translate('reopenFailed'));
      logger.error('Failed to reopen publishing item', error);
    } finally {
      try {
        await reconcileItem(item.id, true);
      } finally {
        setPendingAction(null);
      }
    }
  };
  const isItemFailed = (item: PublishingContentLibraryItem) =>
    item.type === 'post' &&
    Boolean(
      item.release
        ? item.release.targets?.some(canRetryTarget)
        : item.status === 'failed' && !publishRecovery(item.targetError),
    );
  // The posts behind a row, which the one delete flow works on. A release is
  // its channel posts; articles and newsletters are not posts and have none.
  const getItemPosts = (item: PublishingContentLibraryItem): IPost[] => {
    if (item.release) {
      return (item.release.targets ?? []).flatMap(
        (target) => postsById.get(target.id) ?? [],
      );
    }
    const post = item.type === 'post' ? postsById.get(item.id) : undefined;
    return post ? [post] : [];
  };
  // A draft, a cancelled post and a failed one never went out, so deleting
  // them is one tap away. Anything live goes through the menu.
  const hasQuickDelete = (item: PublishingContentLibraryItem) =>
    QUICK_DELETE_STATUSES.has(item.status) && getItemPosts(item).length > 0;
  const deleteItem = (item: PublishingContentLibraryItem) => {
    confirmPostRemoval(getItemPosts(item), async (removedIds) => {
      onItemRemoved(item);
      await reconcileItem(item.id, Boolean(item.release), removedIds);
    });
  };
  const cancelItem = async (item: PublishingContentLibraryItem) => {
    if (!item.release) return;
    setPendingAction(`cancel:${item.id}`);
    try {
      await (await getReleasesService()).cancel(item.release.id);
    } catch (error) {
      notificationsService.error(translate('cancelFailed'));
      logger.error('Failed to cancel publishing item', error);
    } finally {
      try {
        await reconcileItem(item.id, true);
      } finally {
        setPendingAction(null);
      }
    }
  };
  const publishItemNow = async (item: PublishingContentLibraryItem) => {
    if (!item.release) return;
    setPendingAction(`publish:${item.id}`);
    try {
      await (await getReleasesService()).publishNow(item.release.id);
    } catch (error) {
      notificationsService.error(translate('publishNowFailed'));
      logger.error('Failed to publish item now', error);
    } finally {
      try {
        await reconcileItem(item.id, true);
      } finally {
        setPendingAction(null);
      }
    }
  };
  const confirmPublishNow = (item: PublishingContentLibraryItem) =>
    openConfirm({
      confirmLabel: translate('publishNow'),
      label: translate('publishNowTitle'),
      message: [
        translate('publishNowMessage', { title: item.title }),
        ...(item.release?.targets?.some(
          (target) => target.platform === CredentialPlatform.YOUTUBE,
        )
          ? [
              `${translateUpload('certify')} https://www.youtube.com/t/terms. ${translateUpload('rights')}`,
            ]
          : []),
      ].join(' '),
      onConfirm: async () => {
        await publishItemNow(item);
      },
    });
  // TikTok asks how a video should be delivered before it goes out, so it is
  // published from the post page. Publishing a post that waits for approval, or
  // that a rule held, approves it, so that takes an approver.
  const canPublishNow = (item: PublishingContentLibraryItem) =>
    Boolean(item.release) &&
    (canApprove ||
      !(item.isAwaitingReview || getItemPosts(item).some(takesPostApprover))) &&
    (item.status === 'draft' || item.status === 'scheduled') &&
    !item.release?.targets?.some(
      (target) => target.platform === CredentialPlatform.TIKTOK,
    );
  const getOverflowActions = (item: PublishingContentLibraryItem) => [
    ...(canPublishNow(item)
      ? [
          {
            icon: <Send aria-hidden="true" className="size-4" />,
            id: `publish-now:${item.id}`,
            label: translate('publishNow'),
            onSelect: () => confirmPublishNow(item),
          },
        ]
      : []),
    ...(item.release && item.status === 'scheduled'
      ? [
          {
            icon: <XCircle aria-hidden="true" className="size-4" />,
            id: `cancel:${item.id}`,
            label: translate('cancelPost'),
            onSelect: () => {
              void cancelItem(item);
            },
          },
        ]
      : []),
    ...(isItemCancelled(item)
      ? [
          {
            icon: <Undo2 aria-hidden="true" className="size-4" />,
            id: `reopen-draft:${item.id}`,
            label: translate('reopenAsDraft'),
            onSelect: () => {
              void reopenItem(item, 'draft');
            },
          },
        ]
      : []),
    ...(item.release?.targets ?? []).flatMap((target) => [
      {
        icon: <ExternalLink aria-hidden="true" className="size-4" />,
        id: `target:${target.id}`,
        label: translate('openTarget', { platform: target.platform }),
        href: href(getPublishingPostHref(target.id)),
      },
      ...(isTargetLive(target) && isSourcePostVariationPlatform(target.platform)
        ? [
            {
              icon: <Layers aria-hidden="true" className="size-4" />,
              id: `variations:${target.id}`,
              label: translate('variations', { platform: target.platform }),
              href: href(
                buildSourcePostVariationsHref({
                  platform: target.platform,
                  postId: target.id,
                }),
              ),
            },
          ]
        : []),
    ]),
    ...(!hasQuickDelete(item) && getItemPosts(item).length > 0
      ? [
          {
            icon: <Trash2 aria-hidden="true" className="size-4" />,
            id: `delete:${item.id}`,
            isDestructive: true,
            label: translate('deletePost'),
            onSelect: () => deleteItem(item),
          },
        ]
      : []),
  ];
  const runPrimaryAction = (item: PublishingContentLibraryItem) => {
    if (isItemFailed(item)) void retryItem(item);
    else if (isItemCancelled(item) && item.release)
      void reopenItem(item, 'schedule');
    else onOpen(item);
  };
  const getPrimaryLabelKey = (item: PublishingContentLibraryItem) =>
    isItemFailed(item)
      ? 'retry'
      : isItemCancelled(item) && item.release
        ? 'reopen'
        : 'open';

  // Icon-only actions; the row or card reveals them on hover or focus.
  // The per-target overflow menu varies by item, so it is not a static list.
  const renderItemActions = (item: PublishingContentLibraryItem) => {
    const primaryLabel = translate(getPrimaryLabelKey(item));
    return (
      <CollectionItemActions
        className="justify-end"
        overflow={getOverflowActions(item)}
        primary={
          <>
            <Button
              ariaLabel={primaryLabel}
              icon={
                isItemFailed(item) ? (
                  <RotateCcw aria-hidden="true" />
                ) : getPrimaryLabelKey(item) === 'reopen' ? (
                  <Undo2 aria-hidden="true" />
                ) : (
                  <Eye aria-hidden="true" />
                )
              }
              isDisabled={pendingAction !== null}
              size={ButtonSize.ICON}
              tooltip={primaryLabel}
              tooltipPosition="left"
              variant={ButtonVariant.GHOST}
              withWrapper={false}
              onClick={(event) => {
                event.stopPropagation();
                runPrimaryAction(item);
              }}
            />
            {hasQuickDelete(item) ? (
              <Button
                ariaLabel={translate('delete')}
                icon={<Trash2 aria-hidden="true" />}
                isDisabled={pendingAction !== null}
                size={ButtonSize.ICON}
                tooltip={translate('delete')}
                tooltipPosition="left"
                variant={ButtonVariant.GHOST}
                withWrapper={false}
                onClick={(event) => {
                  event.stopPropagation();
                  deleteItem(item);
                }}
              />
            ) : null}
          </>
        }
      />
    );
  };

  return { renderItemActions };
}
