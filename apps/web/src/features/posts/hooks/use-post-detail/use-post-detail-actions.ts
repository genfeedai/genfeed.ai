'use client';

import { TargetExecutionState } from '@genfeedai/contracts';
import { needsScheduleRecovery } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  IPost,
  PostQuickActionKey,
} from '@genfeedai/contracts/interfaces';
import type {
  PostsService,
  PostUpdateInput,
} from '@genfeedai/services/content/posts.service';
import type { ReleaseGroupsService } from '@genfeedai/services/content/release-groups.service';
import {
  getJsonApiErrorMember,
  getJsonApiErrorMessage,
} from '@genfeedai/services/core/json-api-error-message';
import { logger } from '@genfeedai/services/core/logger.service';
import type { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { isSafeDiagnosticText } from '@genfeedai/services/core/operation-error';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { useCallback } from 'react';
import { useConfirmPostRemoval } from '@/features/posts/hooks/use-confirm-post-removal/use-confirm-post-removal';
import { requirePostId } from './require-post-id';
import type { UsePostDetailDraftsReturn } from './use-post-detail-drafts';

const REWRITE_LIMIT_REASON_PATTERN =
  /^The rewrite does not fit the [1-9]\d{0,5}-character limit for [a-z][a-z_]{0,30}\. Shorten the instruction or the draft and try again\.$/;

export interface UsePostDetailActionsOptions {
  post: IPost | null;
  getPostsService: () => Promise<PostsService>;
  getReleaseGroupsService: () => Promise<ReleaseGroupsService>;
  notificationsService: NotificationsService;
  router: AppRouterInstance;
  fetchPost: () => Promise<void>;
  updateActivePost: (
    updates: PostUpdateInput,
    successMessage?: string,
    silent?: boolean,
  ) => Promise<IPost | null>;
  /** Auto-save bookkeeping; a deleted post must not fire a pending save. */
  autoSaveRefs: UsePostDetailDraftsReturn['autoSaveRefs'];
  /** Runs once the post is deleted; without it the page leaves for Publishing. */
  onDeleted?: () => void;

  // Draft accessors
  adoptSavedText: UsePostDetailDraftsReturn['adoptSavedText'];
  flushDrafts: UsePostDetailDraftsReturn['flushDrafts'];
  scheduleDraft: string;
  isContentDirty: boolean;
  isScheduleDirty: boolean;
  setIsSavingDescription: React.Dispatch<React.SetStateAction<boolean>>;
  setIsSavingSchedule: React.Dispatch<React.SetStateAction<boolean>>;
  setEnhancingPostId: React.Dispatch<React.SetStateAction<string | null>>;
  setEnhancingAction: React.Dispatch<React.SetStateAction<string | null>>;
}

export interface UsePostDetailActionsReturn {
  handleContentSave: () => Promise<void>;
  handleScheduleSave: () => Promise<void>;
  handlePublishNow: () => Promise<void>;
  /** Approves a post a publish hold paused, so it goes back on its schedule. */
  handleApproveHeld: () => Promise<void>;
  handleRetryPublish: () => Promise<void>;
  handlePublishViaTikTokApp: () => Promise<void>;
  handleDeletePost: () => void;
  /** Edits the published post on its network. Resolves true once the network confirmed it. */
  /** Stores whether a post Genfeed cannot read still exists. */
  handleAnswerLiveCheck: (isLive: boolean) => Promise<boolean>;
  handleEditOnPlatform: (changes: {
    description?: string;
    label?: string;
  }) => Promise<boolean>;
  handleQuickAction: (
    postId: string,
    prompt: string,
    actionKey: PostQuickActionKey,
    tone?: 'professional' | 'casual' | 'viral' | 'educational' | 'humorous',
  ) => Promise<string | null>;
  handlePerTweetEnhance: (
    postId: string,
    prompt: string,
    tone?: 'professional' | 'casual' | 'viral' | 'educational' | 'humorous',
  ) => Promise<string | null>;
  handleDraftThread: (
    postId: string,
    tone?: 'professional' | 'casual' | 'viral' | 'educational' | 'humorous',
  ) => Promise<string[] | null>;
}

/**
 * The post is gone, so whatever was typed into it cannot be saved. Cancel its
 * pending timer and mark the drafts saved so no later timer patches it.
 */
function settleAutoSave(
  refs: UsePostDetailDraftsReturn['autoSaveRefs'],
  postId: string,
): void {
  const pendingTimeout = refs.timeouts.current.get(postId);
  if (pendingTimeout) {
    clearTimeout(pendingTimeout);
    refs.timeouts.current.delete(postId);
  }
  refs.lastSavedDescriptions.current.set(
    postId,
    refs.currentDescriptions.current.get(postId) ?? '',
  );
  refs.lastSavedLabels.current.set(
    postId,
    refs.currentLabels.current.get(postId) ?? '',
  );
}

function getSafeRewriteReason(error: unknown): string | undefined {
  const member = getJsonApiErrorMember(error);
  const detail = member?.detail?.trim();
  if (!detail || !isSafeDiagnosticText(detail)) return undefined;

  // Only the documented rewrite failures are public copy. A 422/503 alone
  // does not make arbitrary provider diagnostics safe to display.
  if (
    member?.status === 503 &&
    detail === 'The AI returned no text for this rewrite. Try again.'
  ) {
    return detail;
  }
  if (member?.status === 422 && REWRITE_LIMIT_REASON_PATTERN.test(detail)) {
    return detail;
  }
  return undefined;
}

export function usePostDetailActions({
  post,
  getPostsService,
  getReleaseGroupsService,
  notificationsService,
  router,
  fetchPost,
  updateActivePost,
  autoSaveRefs,
  onDeleted,
  adoptSavedText,
  flushDrafts,
  scheduleDraft,
  isContentDirty,
  isScheduleDirty,
  setIsSavingDescription,
  setIsSavingSchedule,
  setEnhancingPostId,
  setEnhancingAction,
}: UsePostDetailActionsOptions): UsePostDetailActionsReturn {
  const confirmPostRemoval = useConfirmPostRemoval();
  const { href } = useOrgUrl();

  // Content save handler
  const handleContentSave = useCallback(async () => {
    if (!isContentDirty) return;
    setIsSavingDescription(true);
    try {
      if (await flushDrafts()) notificationsService.success('Post updated');
    } finally {
      setIsSavingDescription(false);
    }
  }, [
    flushDrafts,
    isContentDirty,
    notificationsService,
    setIsSavingDescription,
  ]);

  const resolveReleaseGroupId = useCallback(async (): Promise<string> => {
    if (!post) {
      throw new Error('Post is required');
    }
    const releases = await getReleaseGroupsService();
    const release = await releases.ensureFromPost(requirePostId(post));
    return release.id;
  }, [getReleaseGroupsService, post]);

  const commitSchedule = useCallback(
    async (scheduledAt: string, successMessage: string) => {
      if (!post) {
        return;
      }

      setIsSavingSchedule(true);
      try {
        const releases = await getReleaseGroupsService();
        const groupId = await resolveReleaseGroupId();
        const postId = requirePostId(post);
        const release = await releases.scheduleTarget(
          groupId,
          postId,
          scheduledAt,
        );
        await fetchPost();
        const target = release.targets?.find((item) => item.id === postId);
        if (target?.executionState !== TargetExecutionState.SCHEDULED) {
          notificationsService.error(
            target?.error?.message ??
              'Could not confirm the schedule for this post.',
          );
          return;
        }
        notificationsService.success(successMessage);
      } catch (err) {
        logger.error('Failed to update schedule', err);
        notificationsService.error(
          getJsonApiErrorMessage(err, 'Failed to update schedule'),
        );
      } finally {
        setIsSavingSchedule(false);
      }
    },
    [
      fetchPost,
      getReleaseGroupsService,
      notificationsService,
      post,
      resolveReleaseGroupId,
      setIsSavingSchedule,
    ],
  );

  const handleScheduleSave = useCallback(async () => {
    if (!post || !isScheduleDirty) {
      return;
    }

    if (!(await flushDrafts())) return;
    if (!scheduleDraft) {
      setIsSavingSchedule(true);
      try {
        const cleared = await updateActivePost(
          {
            scheduledDate: '',
            targetExecutionState: TargetExecutionState.DRAFT,
          },
          'Schedule updated',
          true,
        );
        if (!cleared) {
          notificationsService.error('Failed to update schedule');
          return;
        }
        await fetchPost();
        notificationsService.success('Schedule date cleared');
      } catch (err) {
        logger.error('Failed to update schedule', err);
        notificationsService.error(
          getJsonApiErrorMessage(err, 'Failed to update schedule'),
        );
      } finally {
        setIsSavingSchedule(false);
      }
      return;
    }

    await commitSchedule(scheduleDraft, 'Schedule date updated');
  }, [
    flushDrafts,
    commitSchedule,
    fetchPost,
    isScheduleDirty,
    notificationsService,
    post,
    scheduleDraft,
    setIsSavingSchedule,
    updateActivePost,
  ]);

  const handlePublishNow = useCallback(async () => {
    if (!post) {
      return;
    }

    setIsSavingSchedule(true);
    try {
      if (!(await flushDrafts())) return;
      // No client timestamp: the server stamps its own clock so skew or
      // latency can't reject the request or silently schedule it instead.
      const releases = await getReleaseGroupsService();
      const groupId = await resolveReleaseGroupId();
      const state = post.targetExecutionState;
      if (state && needsScheduleRecovery(post, Date.now())) {
        await releases.publishTargetNow(groupId, requirePostId(post), {
          state,
          scheduledDate: post.scheduledDate
            ? new Date(post.scheduledDate).toISOString()
            : null,
        });
      } else await releases.publishTargetNow(groupId, requirePostId(post));
      await fetchPost();
      notificationsService.success('Publishing now');
    } catch (err) {
      logger.error('Failed to publish now', err);
      notificationsService.error(
        getJsonApiErrorMessage(err, 'Failed to publish now'),
      );
    } finally {
      setIsSavingSchedule(false);
    }
  }, [
    flushDrafts,
    fetchPost,
    getReleaseGroupsService,
    notificationsService,
    post,
    resolveReleaseGroupId,
    setIsSavingSchedule,
  ]);

  // A member's resume in the app is the human review a publish hold waits for.
  // The review is of the displayed post: its edits are saved first, so the
  // approval binds the text on screen, and only this post is resumed, so a held
  // sibling nobody looked at stays paused.
  const handleApproveHeld = useCallback(async () => {
    if (!post) {
      return;
    }

    setIsSavingSchedule(true);
    try {
      if (!(await flushDrafts())) return;
      const releases = await getReleaseGroupsService();
      const groupId = await resolveReleaseGroupId();
      const postId = requirePostId(post);
      const release = await releases.resume(groupId, postId);
      await fetchPost();
      // The release can answer with this post still paused (its channel
      // failed validation while resuming): say so instead of "approved".
      const target = release.targets?.find((item) => item.id === postId);
      if (target?.executionState !== TargetExecutionState.SCHEDULED) {
        notificationsService.error(
          target?.error?.message ??
            'This post could not be approved yet. Check its channel and media, then approve it again.',
        );
        return;
      }
      notificationsService.success('Post approved');
    } catch (err) {
      logger.error('Failed to approve held post', err);
      notificationsService.error('Failed to approve this post');
    } finally {
      setIsSavingSchedule(false);
    }
  }, [
    flushDrafts,
    fetchPost,
    getReleaseGroupsService,
    notificationsService,
    post,
    resolveReleaseGroupId,
    setIsSavingSchedule,
  ]);

  // A failed target can't be re-scheduled through the release (409 "cannot be
  // scheduled from failed"); the retry endpoint re-arms it, and its failed
  // thread replies, instead.
  const handleRetryPublish = useCallback(async () => {
    if (!post) {
      return;
    }

    setIsSavingSchedule(true);
    try {
      if (!(await flushDrafts())) return;
      const service = await getPostsService();
      await service.retry(requirePostId(post));
      await fetchPost();
      notificationsService.success('Retrying publish');
    } catch (err) {
      logger.error('Failed to retry publish', err);
      notificationsService.error(
        getJsonApiErrorMessage(err, 'Failed to retry publish'),
      );
    } finally {
      setIsSavingSchedule(false);
    }
  }, [
    flushDrafts,
    fetchPost,
    getPostsService,
    notificationsService,
    post,
    setIsSavingSchedule,
  ]);

  const handlePublishViaTikTokApp = useCallback(async () => {
    if (!post) {
      return;
    }

    setIsSavingSchedule(true);
    try {
      if (!(await flushDrafts())) return;
      const releases = await getReleaseGroupsService();
      const groupId = await resolveReleaseGroupId();
      await releases.publishTargetViaTikTokApp(groupId, requirePostId(post));
      notificationsService.info('TikTok Inbox upload queued');
      await fetchPost();
    } catch (err) {
      logger.error('Failed to send video to TikTok app', err);
      notificationsService.error('Failed to send video to TikTok app');
    } finally {
      setIsSavingSchedule(false);
    }
  }, [
    flushDrafts,
    fetchPost,
    getReleaseGroupsService,
    notificationsService,
    post,
    resolveReleaseGroupId,
    setIsSavingSchedule,
  ]);

  // Delete post handler: the shared confirm flow, published posts included
  const handleDeletePost = useCallback(() => {
    if (!post) {
      return;
    }

    const postId = requirePostId(post);
    confirmPostRemoval([post], async () => {
      settleAutoSave(autoSaveRefs, postId);
      if (onDeleted) {
        onDeleted();
        return;
      }
      router.push(href(APP_ROUTES.PUBLISHING.ROOT));
    });
  }, [post, autoSaveRefs, confirmPostRemoval, onDeleted, router, href]);

  // The network copy is edited first; the API stores the same text in Genfeed
  // only once the network confirmed it, so a refusal leaves both unchanged.
  const handleEditOnPlatform = useCallback(
    async (changes: {
      description?: string;
      label?: string;
    }): Promise<boolean> => {
      if (!post) {
        return false;
      }

      try {
        const service = await getPostsService();
        await service.editOnPlatform(requirePostId(post), changes);
        adoptSavedText(changes);
        await fetchPost();
        notificationsService.success('Post updated on the network');
        return true;
      } catch (err) {
        logger.error('Edit on the network failed', err);
        const detail = getJsonApiErrorMember(err)?.detail?.trim();
        notificationsService.error(
          detail && isSafeDiagnosticText(detail)
            ? detail
            : 'The network did not accept the edit. Nothing was changed.',
        );
        return false;
      }
    },
    [post, getPostsService, adoptSavedText, fetchPost, notificationsService],
  );

  const handleAnswerLiveCheck = useCallback(
    async (isLive: boolean): Promise<boolean> => {
      if (!post) {
        return false;
      }

      try {
        const service = await getPostsService();
        await service.answerLiveCheck(requirePostId(post), isLive);
        await fetchPost();
        notificationsService.success(
          isLive
            ? 'Genfeed will check this post again'
            : 'Post marked as deleted',
        );
        return true;
      } catch (err) {
        logger.error('Storing whether the post still exists failed', err);
        notificationsService.error('Your answer was not saved. Try again.');
        return false;
      }
    },
    [post, getPostsService, fetchPost, notificationsService],
  );

  // AI rewrites return a proposal; the caller decides whether to apply it.
  const requestRewriteDraft = useCallback(
    async (
      actionPostId: string,
      prompt: string,
      tone?: 'professional' | 'casual' | 'viral' | 'educational' | 'humorous',
      actionKey: PostQuickActionKey | null = null,
    ): Promise<string | null> => {
      if (!post) {
        return null;
      }

      setEnhancingPostId(actionPostId);
      setEnhancingAction(actionKey);

      try {
        const service = await getPostsService();
        const draft = await service.enhance(actionPostId, prompt, tone, {
          isDraft: true,
        });
        if (!draft.description) {
          notificationsService.error(
            'The AI returned no text for this rewrite. Try again.',
          );
          return null;
        }
        return draft.description;
      } catch (err) {
        logger.error('AI rewrite failed', err);
        const reason = getSafeRewriteReason(err);
        notificationsService.error(
          reason
            ? `Failed to rewrite. ${reason}`
            : 'Failed to rewrite. Try again.',
        );
        return null;
      } finally {
        setEnhancingPostId(null);
        setEnhancingAction(null);
      }
    },
    [
      post,
      getPostsService,
      notificationsService,
      setEnhancingPostId,
      setEnhancingAction,
    ],
  );

  const handleQuickAction = useCallback(
    (
      actionPostId: string,
      prompt: string,
      actionKey: PostQuickActionKey,
      tone?: 'professional' | 'casual' | 'viral' | 'educational' | 'humorous',
    ) => requestRewriteDraft(actionPostId, prompt, tone, actionKey),
    [requestRewriteDraft],
  );

  const handlePerTweetEnhance = useCallback(
    (
      enhancePostId: string,
      prompt: string,
      tone?: 'professional' | 'casual' | 'viral' | 'educational' | 'humorous',
    ) => requestRewriteDraft(enhancePostId, prompt, tone),
    [requestRewriteDraft],
  );

  // Proposed X replies; nothing is saved until the user adds them.
  const handleDraftThread = useCallback(
    async (
      draftPostId: string,
      tone?: 'professional' | 'casual' | 'viral' | 'educational' | 'humorous',
    ): Promise<string[] | null> => {
      if (!post) {
        return null;
      }

      setEnhancingPostId(draftPostId);
      setEnhancingAction(null);

      try {
        const service = await getPostsService();
        const replies = await service.draftThread(draftPostId, 4, tone);
        return replies.length > 0 ? replies : null;
      } catch (err) {
        logger.error('Thread draft failed', err);
        notificationsService.error('Failed to draft the thread. Try again.');
        return null;
      } finally {
        setEnhancingPostId(null);
      }
    },
    [
      post,
      getPostsService,
      notificationsService,
      setEnhancingPostId,
      setEnhancingAction,
    ],
  );

  return {
    handleApproveHeld,
    handleContentSave,
    handleDraftThread,
    handleDeletePost,
    handleAnswerLiveCheck,
    handleEditOnPlatform,
    handlePerTweetEnhance,
    handlePublishNow,
    handleRetryPublish,
    handlePublishViaTikTokApp,
    handleQuickAction,
    handleScheduleSave,
  };
}
