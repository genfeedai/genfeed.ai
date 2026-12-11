'use client';

import { PageScope } from '@genfeedai/contracts';
import type { IIngredient, IPost } from '@genfeedai/contracts/interfaces';
import type { PostsService } from '@genfeedai/services/content/posts.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { isServiceOperationError } from '@genfeedai/services/core/operation-error';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface UsePostDetailDraftsOptions {
  postId: string;
  scope: PageScope;
  post: IPost | null;
  setPost: React.Dispatch<React.SetStateAction<IPost | null>>;
  getPostsService: () => Promise<PostsService>;
  handleUpdateChild: (childId: string, updates: Partial<IPost>) => void;
  updateDescriptionRefs: (refPostId: string, description: string) => void;
  updateLabelRefs: (refPostId: string, label: string) => void;
}

export interface UsePostDetailDraftsReturn {
  // Draft values
  labelDraft: string;
  setLabelDraft: (value: string) => void;
  descriptionDraft: string;
  setDescriptionDraft: (value: string) => void;
  childDescriptions: Map<string, string>;
  setChildDescription: (childId: string, value: string) => void;
  scheduleDraft: string;
  setScheduleDraft: (value: string) => void;
  selectedIngredients: IIngredient[];
  setSelectedIngredients: React.Dispatch<React.SetStateAction<IIngredient[]>>;

  // Dirty flags
  isContentDirty: boolean;
  isScheduleDirty: boolean;
  isDescriptionDirty: boolean;
  isLabelDirty: boolean;

  autoSaveRefs: {
    currentDescriptions: React.RefObject<Map<string, string>>;
    lastSavedDescriptions: React.RefObject<Map<string, string>>;
    currentLabels: React.RefObject<Map<string, string>>;
    lastSavedLabels: React.RefObject<Map<string, string>>;
    timeouts: React.RefObject<Map<string, NodeJS.Timeout>>;
  };
  performAutoSaveForPost: (postId: string) => Promise<void>;
}

function toScheduleDraft(post: IPost): string {
  if (!post.scheduledDate) return '';
  return typeof post.scheduledDate === 'string'
    ? post.scheduledDate
    : new Date(post.scheduledDate).toISOString();
}

export function usePostDetailDrafts({
  postId,
  scope,
  post,
  setPost,
  getPostsService,
  handleUpdateChild,
  updateDescriptionRefs,
  updateLabelRefs,
}: UsePostDetailDraftsOptions): UsePostDetailDraftsReturn {
  const [labelDraft, setLabelDraft] = useState('');
  const [descriptionDraft, setDescriptionDraft] = useState('');
  const [childDescriptions, setChildDescriptions] = useState<
    Map<string, string>
  >(new Map());
  const scheduleSource = post ? toScheduleDraft(post) : null;
  const [scheduleDraft, setScheduleDraft] = useState(scheduleSource ?? '');
  const [selectedIngredients, setSelectedIngredients] = useState<IIngredient[]>(
    post?.ingredients || [],
  );
  const ingredientsSource = post
    ? (post.ingredients || []).map((ingredient) => ingredient.id).join('\u0001')
    : null;
  // The saved schedule and slide order replace the drafts when they change
  // (another post, or the server's copy), during render so no frame shows the
  // stale draft. Slide order is part of the selection: a reorder resyncs too.
  useResetOnChange([post?.id, scheduleSource], () => {
    if (scheduleSource !== null) setScheduleDraft(scheduleSource);
  });
  useResetOnChange([post?.id, ingredientsSource], () => {
    if (post) setSelectedIngredients(post.ingredients || []);
  });

  // Refs for reading current draft values without effect dependencies
  const descriptionDraftRef = useRef(descriptionDraft);
  descriptionDraftRef.current = descriptionDraft;
  const labelDraftRef = useRef(labelDraft);
  labelDraftRef.current = labelDraft;

  // Auto-save refs
  const autoSaveTimeoutsRef = useRef<Map<string, NodeJS.Timeout>>(new Map());
  const lastSavedDescriptionsRef = useRef<Map<string, string>>(new Map());
  const currentDescriptionsRef = useRef<Map<string, string>>(new Map());
  const lastSavedLabelsRef = useRef<Map<string, string>>(new Map());
  const currentLabelsRef = useRef<Map<string, string>>(new Map());
  // What the server last told us each text was. A post that comes back with
  // exactly this value is an echo of a save, or of a read we already applied;
  // it must never rewrite a draft the person is still typing in.
  const seenDescriptionsRef = useRef<Map<string, string>>(new Map());
  const seenLabelsRef = useRef<Map<string, string>>(new Map());
  const lastPostIdRef = useRef<string | null>(null);

  // Dirty flags
  const isDescriptionDirty = post
    ? descriptionDraft.trim() !== post.description
    : false;

  const isLabelDirty = post ? labelDraft.trim() !== (post.label || '') : false;

  const isContentDirty = isDescriptionDirty || isLabelDirty;

  // An unscheduled post has no date; its empty draft is not a change.
  const isScheduleDirty = !!(
    post && scheduleDraft !== (post.scheduledDate ?? '')
  );

  // use-effect-audit: ignore seeds the saved-value refs and drafts when a different post loads
  useEffect(() => {
    if (!post) {
      return;
    }

    const isNewPost = lastPostIdRef.current !== post.id;
    if (!isNewPost) {
      return;
    }

    const children = post.children || [];
    const allPostsToInit = [post, ...children];

    allPostsToInit.forEach((p) => {
      currentDescriptionsRef.current.set(p.id, p.description ?? '');
      lastSavedDescriptionsRef.current.set(p.id, p.description ?? '');
      currentLabelsRef.current.set(p.id, p.label ?? '');
      lastSavedLabelsRef.current.set(p.id, p.label ?? '');
      seenDescriptionsRef.current.set(p.id, p.description ?? '');
      seenLabelsRef.current.set(p.id, p.label ?? '');
      updateDescriptionRefs(p.id, p.description ?? '');
      updateLabelRefs(p.id, p.label ?? '');
    });

    lastPostIdRef.current = post.id;

    setDescriptionDraft(post.description ?? '');
    setLabelDraft(post.label ?? '');

    const childDescriptionsMap = new Map<string, string>();
    children.forEach((child) => {
      childDescriptionsMap.set(child.id, child.description ?? '');
    });
    setChildDescriptions(childDescriptionsMap);
  }, [post?.id, updateDescriptionRefs, updateLabelRefs, post]);

  // A value the server reports that we have not seen yet (another tab, the
  // agent, a refetch) replaces a draft only when the draft has no unsaved
  // typing. The echo of our own save is skipped: rewriting a controlled input
  // or the editor with it moves the caret to the end and drops what was typed
  // while the save was in flight.
  // use-effect-audit: ignore applies new saved values to the drafts that have no unsaved typing
  useEffect(() => {
    if (!post || lastPostIdRef.current !== post.id) {
      return;
    }

    const children = post.children || [];
    const adoptedDescriptions = new Map<string, string>();

    [post, ...children].forEach((p) => {
      const desc = p.description ?? '';
      if (desc !== seenDescriptionsRef.current.get(p.id)) {
        seenDescriptionsRef.current.set(p.id, desc);
        if (
          currentDescriptionsRef.current.get(p.id) ===
          lastSavedDescriptionsRef.current.get(p.id)
        ) {
          lastSavedDescriptionsRef.current.set(p.id, desc);
          currentDescriptionsRef.current.set(p.id, desc);
          adoptedDescriptions.set(p.id, desc);
        }
      }

      const lbl = p.label ?? '';
      if (lbl !== seenLabelsRef.current.get(p.id)) {
        seenLabelsRef.current.set(p.id, lbl);
        if (
          currentLabelsRef.current.get(p.id) ===
          lastSavedLabelsRef.current.get(p.id)
        ) {
          lastSavedLabelsRef.current.set(p.id, lbl);
          currentLabelsRef.current.set(p.id, lbl);
          if (p.id === post.id) {
            setLabelDraft(lbl);
          }
        }
      }
    });

    const adoptedParent = adoptedDescriptions.get(post.id);
    if (adoptedParent !== undefined) {
      setDescriptionDraft(adoptedParent);
    }

    if (children.length === 0) {
      setChildDescriptions((prev) => (prev.size > 0 ? new Map() : prev));
      return;
    }

    setChildDescriptions((prev) => {
      const updated = new Map(prev);
      let hasChanges = false;

      children.forEach((child) => {
        const adopted = adoptedDescriptions.get(child.id);
        if (adopted !== undefined) {
          if (updated.get(child.id) !== adopted) {
            updated.set(child.id, adopted);
            hasChanges = true;
          }
        } else if (!updated.has(child.id)) {
          updated.set(child.id, child.description ?? '');
          hasChanges = true;
        }
      });

      const childIds = new Set(children.map((c) => c.id));
      prev.forEach((_, childId) => {
        if (!childIds.has(childId)) {
          updated.delete(childId);
          hasChanges = true;
        }
      });

      return hasChanges ? updated : prev;
    });
  }, [post]);

  const performAutoSaveForPost = useCallback(
    async (postIdToSave: string) => {
      if (!postIdToSave) {
        return;
      }

      const currentDescription =
        currentDescriptionsRef.current.get(postIdToSave) || '';
      const currentLabel = (
        currentLabelsRef.current.get(postIdToSave) || ''
      ).trim();
      const lastSavedDescription =
        lastSavedDescriptionsRef.current.get(postIdToSave) || '';
      const lastSavedLabel = (
        lastSavedLabelsRef.current.get(postIdToSave) || ''
      ).trim();

      const descriptionChanged = currentDescription !== lastSavedDescription;
      const labelChanged = currentLabel !== lastSavedLabel;

      if (!descriptionChanged && !labelChanged) {
        return;
      }

      try {
        const service = await getPostsService();
        const updates: { description?: string; label?: string } = {};

        if (descriptionChanged) {
          updates.description = currentDescription;
        }
        if (labelChanged) {
          updates.label = currentLabel;
        }

        const updatedPost = await service.patch(postIdToSave, updates);

        // The draft keeps whatever was typed while the request was in flight.
        // What was sent is now the saved value; the server's own copy (it may
        // trim or normalise) is only recorded as seen, so its echo is not
        // written back over the draft.
        if (updates.description !== undefined) {
          lastSavedDescriptionsRef.current.set(
            postIdToSave,
            updates.description,
          );
          seenDescriptionsRef.current.set(
            postIdToSave,
            updatedPost.description ?? '',
          );
        }
        if (updates.label !== undefined) {
          lastSavedLabelsRef.current.set(postIdToSave, updates.label);
          seenLabelsRef.current.set(postIdToSave, updatedPost.label ?? '');
        }

        if (postIdToSave === post?.id) {
          setPost((prevPost) => ({
            ...updatedPost,
            children: updatedPost.children ?? prevPost?.children ?? [],
            credential: updatedPost.credential ?? prevPost?.credential,
          }));
        } else {
          handleUpdateChild(postIdToSave, {
            description: updatedPost.description,
            label: updatedPost.label,
          });
        }
      } catch (err) {
        // The post was deleted (here, in another tab, or by the agent) after
        // the edit and before the timer fired. There is nothing left to save,
        // so settle the drafts as saved and stay quiet: Sentry is for failures.
        if (isServiceOperationError(err) && err.status === 404) {
          const pendingTimeout = autoSaveTimeoutsRef.current.get(postIdToSave);
          if (pendingTimeout) {
            clearTimeout(pendingTimeout);
            autoSaveTimeoutsRef.current.delete(postIdToSave);
          }
          lastSavedDescriptionsRef.current.set(
            postIdToSave,
            currentDescription,
          );
          lastSavedLabelsRef.current.set(postIdToSave, currentLabel);
          logger.info(`Auto-save skipped, post ${postIdToSave} is gone`);
          return;
        }
        logger.error('Auto-save failed', err);
      }
    },
    [post, getPostsService, handleUpdateChild, setPost],
  );

  // Auto-save effect for parent post (only in Publishing scope)
  // use-effect-audit: ignore timer outside React
  useEffect(() => {
    if (!postId || !post || scope !== PageScope.PUBLISHING) {
      return;
    }

    currentDescriptionsRef.current.set(post.id, descriptionDraft);
    currentLabelsRef.current.set(post.id, labelDraft);

    const currentDescription =
      currentDescriptionsRef.current.get(post.id) || '';
    const lastSavedDescription =
      lastSavedDescriptionsRef.current.get(post.id) || '';
    const currentLabel = (currentLabelsRef.current.get(post.id) || '').trim();
    const lastSavedLabel = (
      lastSavedLabelsRef.current.get(post.id) || ''
    ).trim();

    const descriptionChanged = currentDescription !== lastSavedDescription;
    const labelChanged = currentLabel !== lastSavedLabel;

    if (!descriptionChanged && !labelChanged) {
      return;
    }

    const existingTimeout = autoSaveTimeoutsRef.current.get(post.id);
    if (existingTimeout) {
      clearTimeout(existingTimeout);
    }

    const timeout = setTimeout(() => {
      performAutoSaveForPost(post.id);
    }, 5_000);

    autoSaveTimeoutsRef.current.set(post.id, timeout);

    return () => {
      const timeoutToClear = autoSaveTimeoutsRef.current.get(post.id);
      if (timeoutToClear) {
        clearTimeout(timeoutToClear);
        autoSaveTimeoutsRef.current.delete(post.id);
      }
    };
  }, [
    descriptionDraft,
    labelDraft,
    postId,
    post?.id,
    performAutoSaveForPost,
    scope,
    post,
  ]);

  // Child description setter
  const setChildDescription = useCallback((childId: string, value: string) => {
    currentDescriptionsRef.current.set(childId, value);
    setChildDescriptions((prev) => new Map(prev).set(childId, value));
  }, []);

  return {
    autoSaveRefs: {
      currentDescriptions: currentDescriptionsRef,
      currentLabels: currentLabelsRef,
      lastSavedDescriptions: lastSavedDescriptionsRef,
      lastSavedLabels: lastSavedLabelsRef,
      timeouts: autoSaveTimeoutsRef,
    },
    childDescriptions,
    descriptionDraft,
    isContentDirty,
    isDescriptionDirty,
    isLabelDirty,
    isScheduleDirty,
    labelDraft,
    performAutoSaveForPost,
    scheduleDraft,
    selectedIngredients,
    setChildDescription,
    setDescriptionDraft,
    setLabelDraft,
    setScheduleDraft,
    setSelectedIngredients,
  };
}
