'use client';

import { useConfirmModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import {
  CredentialPlatform,
  PageScope,
  PostStatus,
} from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { logger } from '@services/core/logger.service';
import { useEffect, useState } from 'react';
import type { PostDetailCardProps } from '@/features/posts/props/post-detail-card.props';

type UsePostDetailCardParams = Pick<
  PostDetailCardProps,
  | 'post'
  | 'index'
  | 'scope'
  | 'platform'
  | 'descriptionValue'
  | 'getPostsService'
  | 'onUpdateChild'
  | 'notificationsService'
  | 'onDeleteChild'
  | 'currentDescriptionsRef'
  | 'currentLabelsRef'
  | 'lastSavedDescriptionsRef'
  | 'autoSaveTimeoutsRef'
  | 'performAutoSaveForPost'
>;

export function usePostDetailCard({
  post,
  index,
  scope,
  platform,
  getPostsService,
  descriptionValue,
  onUpdateChild,
  notificationsService,
  onDeleteChild,
  currentDescriptionsRef,
  currentLabelsRef,
  lastSavedDescriptionsRef,
  performAutoSaveForPost,
}: UsePostDetailCardParams) {
  const { openConfirm } = useConfirmModal();

  const isEditable = scope === PageScope.PUBLISHING;
  const isParent = index === 0;

  const [localIngredients, setLocalIngredients] = useState(
    (post.ingredients || []) as IIngredient[],
  );

  const [isSavingLocal, setIsSavingLocal] = useState(false);

  useResetOnChange([post.ingredients, post.id], () => {
    setLocalIngredients((post.ingredients || []) as IIngredient[]);
  });

  // The parent's edit-tracking maps are refs outside React state. A post the
  // maps have not seen is recorded here; one they already track keeps its
  // draft, because the saved copy that comes back after an auto-save must not
  // overwrite what was typed while the save ran.
  // use-effect-audit: ignore records the first post text in the parent's refs
  useEffect(() => {
    if (
      post.description !== undefined &&
      currentDescriptionsRef.current.get(post.id) === undefined
    ) {
      currentDescriptionsRef.current.set(post.id, post.description || '');
    }
    if (
      post.label !== undefined &&
      currentLabelsRef.current.get(post.id) === undefined
    ) {
      currentLabelsRef.current.set(post.id, post.label || '');
    }
  }, [
    post.description,
    post.label,
    post.id,
    currentDescriptionsRef,
    currentLabelsRef,
  ]);

  const handleDelete = async () => {
    try {
      const service = await getPostsService();
      await service.delete(post.id);
      if (onDeleteChild) {
        onDeleteChild(post.id);
      }

      notificationsService.success('Tweet deleted');
    } catch (error) {
      logger.error('Failed to delete tweet', error);
      notificationsService.error('Failed to delete tweet');
    }
  };

  const handleSaveDescription = async () => {
    setIsSavingLocal(true);
    try {
      if (performAutoSaveForPost) {
        await performAutoSaveForPost(post.id);
      } else {
        const description =
          currentDescriptionsRef.current.get(post.id) ?? descriptionValue;
        const service = await getPostsService();
        await service.patch(post.id, { description });
        lastSavedDescriptionsRef.current.set(post.id, description);
        onUpdateChild(post.id, { description });
      }
      if (
        lastSavedDescriptionsRef.current.get(post.id) ===
        currentDescriptionsRef.current.get(post.id)
      ) {
        notificationsService.success('Tweet saved');
      }
    } catch (error) {
      logger.error('Failed to save tweet', error);
      notificationsService.error('Failed to save tweet');
    } finally {
      setIsSavingLocal(false);
    }
  };

  const isGrokTweet = post.description?.trim().startsWith('@grok') ?? false;
  const isTwitter = platform === CredentialPlatform.TWITTER;
  const placeholder = isParent ? "What's happening?" : `Tweet ${index + 1}...`;
  const hasAnalytics =
    post.status === PostStatus.PUBLIC && post.totalViews !== undefined;

  const openDeleteConfirm = () => {
    openConfirm({
      cancelLabel: 'Cancel',
      confirmLabel: 'Delete',
      isError: true,
      label: 'Delete Tweet',
      message: 'Are you sure you want to delete this tweet?',
      onConfirm: handleDelete,
    });
  };

  return {
    isEditable,
    isParent,
    localIngredients,
    isSavingLocal,
    isGrokTweet,
    isTwitter,
    placeholder,
    hasAnalytics,
    handleSaveDescription,
    openDeleteConfirm,
  };
}
