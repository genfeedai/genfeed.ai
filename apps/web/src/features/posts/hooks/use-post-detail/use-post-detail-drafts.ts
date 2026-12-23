'use client';

import { PageScope } from '@genfeedai/contracts';
import type { IIngredient, IPost } from '@genfeedai/contracts/interfaces';
import type { PostsService } from '@genfeedai/services/content/posts.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { isServiceOperationError } from '@genfeedai/services/core/operation-error';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface UsePostDetailDraftsOptions {
  postId: string;
  scope: PageScope;
  post: IPost | null;
  setPost: React.Dispatch<React.SetStateAction<IPost | null>>;
  getPostsService: () => Promise<PostsService>;
  handleUpdateChild: (childId: string, updates: Partial<IPost>) => void;
  onSaveError?: () => void;
  onSaved?: () => void;
  onChildSaved?: () => void;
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
  flushDrafts: () => Promise<boolean>;
  updateDescriptionRefs: (id: string, value: string) => void;
  updateLabelRefs: (id: string, value: string) => void;
  /** Shows text the network and Genfeed already hold, with nothing left to save. */
  adoptSavedText: (changes: { description?: string; label?: string }) => void;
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
  onSaveError,
  onSaved,
  onChildSaved,
}: UsePostDetailDraftsOptions): UsePostDetailDraftsReturn {
  const [labelDraft, setLabelState] = useState('');
  const [descriptionDraft, setDescriptionState] = useState('');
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

  // The outgoing editor owns its pending writes even after the next post opens.
  const session = useMemo(
    () => ({
      postId,
      active: false,
      initialized: false,
      pending: new Map<string, Promise<boolean>>(),
      refs: {
        timeouts: { current: new Map<string, NodeJS.Timeout>() },
        lastSavedDescriptions: { current: new Map<string, string>() },
        currentDescriptions: { current: new Map<string, string>() },
        lastSavedLabels: { current: new Map<string, string>() },
        currentLabels: { current: new Map<string, string>() },
      },
    }),
    [postId],
  );

  const errorHandler = useRef(onSaveError);
  errorHandler.current = onSaveError;
  const updateDescriptionRefs = useCallback(
    (id: string, value: string) => {
      session.refs.currentDescriptions.current.set(id, value);
      session.refs.lastSavedDescriptions.current.set(id, value);
    },
    [session],
  );
  const updateLabelRefs = useCallback(
    (id: string, value: string) => {
      session.refs.currentLabels.current.set(id, value);
      session.refs.lastSavedLabels.current.set(id, value);
    },
    [session],
  );

  const currentSession = useRef(session);
  currentSession.current = session;
  const adoptSavedText = useCallback(
    ({ description, label }: { description?: string; label?: string }) => {
      // Another post may have opened while the network answered.
      const isOpen = currentSession.current === session;
      if (description !== undefined) {
        updateDescriptionRefs(postId, description);
        if (isOpen) setDescriptionState(description);
      }
      if (label !== undefined) {
        updateLabelRefs(postId, label);
        if (isOpen) setLabelState(label);
      }
    },
    [postId, session, updateDescriptionRefs, updateLabelRefs],
  );

  // Dirty flags
  const isDescriptionDirty = post
    ? descriptionDraft !==
      (session.refs.lastSavedDescriptions.current.get(post.id) ??
        post.description ??
        '')
    : false;

  const isLabelDirty = post
    ? labelDraft.trim() !==
      (
        session.refs.lastSavedLabels.current.get(post.id) ??
        post.label ??
        ''
      ).trim()
    : false;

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

    if (session.initialized || post.id !== session.postId) {
      return;
    }

    const children = post.children || [];
    const allPostsToInit = [post, ...children];

    allPostsToInit.forEach((p) => {
      updateDescriptionRefs(p.id, p.description ?? '');
      updateLabelRefs(p.id, p.label ?? '');
    });

    session.initialized = true;

    setDescriptionState(post.description ?? '');
    setLabelState(post.label ?? '');

    const childDescriptionsMap = new Map<string, string>();
    children.forEach((child) => {
      childDescriptionsMap.set(child.id, child.description ?? '');
    });
    setChildDescriptions(childDescriptionsMap);
  }, [session, updateDescriptionRefs, updateLabelRefs, post]);

  // The page reads the saved text once, when a post opens (the effect above).
  // From then on the drafts are the truth: a save response or a refetch never
  // writes over what is being typed. Only the thread's membership follows the
  // post: a new reply gets a draft seeded from its saved text, a removed one
  // loses its draft.
  // use-effect-audit: ignore seeds the draft of a thread post that was added and drops removed ones
  useEffect(() => {
    if (!post || session.postId !== post.id) {
      return;
    }

    const children = post.children || [];

    const ids = new Set([post.id, ...children.map((child) => child.id)]);
    for (const id of session.refs.currentDescriptions.current.keys()) {
      if (ids.has(id)) continue;
      clearTimeout(session.refs.timeouts.current.get(id));
      session.refs.timeouts.current.delete(id);
      session.refs.currentDescriptions.current.delete(id);
      session.refs.lastSavedDescriptions.current.delete(id);
      session.refs.currentLabels.current.delete(id);
      session.refs.lastSavedLabels.current.delete(id);
    }
    for (const child of children) {
      if (session.refs.lastSavedDescriptions.current.has(child.id)) continue;
      session.refs.currentDescriptions.current.set(
        child.id,
        child.description ?? '',
      );
      session.refs.lastSavedDescriptions.current.set(
        child.id,
        child.description ?? '',
      );
      session.refs.currentLabels.current.set(child.id, child.label ?? '');
      session.refs.lastSavedLabels.current.set(child.id, child.label ?? '');
    }

    setChildDescriptions((prev) => {
      const updated = new Map(prev);
      let hasChanges = false;

      for (const child of children) {
        if (!updated.has(child.id)) {
          updated.set(child.id, child.description ?? '');
          hasChanges = true;
        }
      }

      const childIds = new Set(children.map((c) => c.id));
      prev.forEach((_, childId) => {
        if (!childIds.has(childId)) {
          updated.delete(childId);
          hasChanges = true;
        }
      });

      return hasChanges ? updated : prev;
    });
  }, [post, session]);

  const dirty = useCallback(
    (id: string) =>
      (session.refs.currentDescriptions.current.get(id) ?? '') !==
        (session.refs.lastSavedDescriptions.current.get(id) ?? '') ||
      (session.refs.currentLabels.current.get(id) ?? '').trim() !==
        (session.refs.lastSavedLabels.current.get(id) ?? '').trim(),
    [session],
  );

  const write = useCallback(
    async (postIdToSave: string): Promise<boolean> => {
      const currentDescription =
        session.refs.currentDescriptions.current.get(postIdToSave) || '';
      const currentLabel = (
        session.refs.currentLabels.current.get(postIdToSave) || ''
      ).trim();
      const lastSavedDescription =
        session.refs.lastSavedDescriptions.current.get(postIdToSave) || '';
      const lastSavedLabel = (
        session.refs.lastSavedLabels.current.get(postIdToSave) || ''
      ).trim();

      const descriptionChanged = currentDescription !== lastSavedDescription;
      const labelChanged = currentLabel !== lastSavedLabel;

      if (!descriptionChanged && !labelChanged) {
        return true;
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

        if (postIdToSave !== session.postId && onChildSaved) onChildSaved();
        else onSaved?.();
        if (!session.refs.currentDescriptions.current.has(postIdToSave))
          return true;
        // The draft keeps whatever was typed while the request was in flight.
        // What was sent is now the saved value; the server's own copy (it may
        // trim or normalise) never goes back into the draft.
        if (updates.description !== undefined) {
          session.refs.lastSavedDescriptions.current.set(
            postIdToSave,
            updates.description,
          );
        }
        if (updates.label !== undefined) {
          session.refs.lastSavedLabels.current.set(postIdToSave, updates.label);
        }

        if (postIdToSave === session.postId) {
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
        return true;
      } catch (err) {
        // The post was deleted (here, in another tab, or by the agent) after
        // the edit and before the timer fired. There is nothing left to save,
        // so settle the drafts as saved and stay quiet: Sentry is for failures.
        if (isServiceOperationError(err) && err.status === 404) {
          const pendingTimeout =
            session.refs.timeouts.current.get(postIdToSave);
          if (pendingTimeout) {
            clearTimeout(pendingTimeout);
            session.refs.timeouts.current.delete(postIdToSave);
          }
          session.refs.lastSavedDescriptions.current.set(
            postIdToSave,
            currentDescription,
          );
          session.refs.lastSavedLabels.current.set(postIdToSave, currentLabel);
          logger.info(`Auto-save skipped, post ${postIdToSave} is gone`);
          return false;
        }
        logger.error('Auto-save failed', err);
        errorHandler.current?.();
        return false;
      }
    },
    [
      session,
      getPostsService,
      handleUpdateChild,
      setPost,
      onSaved,
      onChildSaved,
    ],
  );

  // One writer per post. Only acknowledge the text that actually reached the server.
  const save = useCallback(
    async function save(id: string): Promise<boolean> {
      clearTimeout(session.refs.timeouts.current.get(id));
      session.refs.timeouts.current.delete(id);
      const active = session.pending.get(id);
      if (active) {
        if (!(await active)) return false;
        if (!dirty(id)) return true;
        return save(id);
      }
      if (!dirty(id)) return true;
      const request = write(id);
      session.pending.set(id, request);
      try {
        return await request;
      } finally {
        session.pending.delete(id);
      }
    },
    [session, dirty, write],
  );

  const performAutoSaveForPost = useCallback(
    async (id: string) => {
      if (!id) return;
      if (
        !(await save(id)) &&
        session.active &&
        dirty(id) &&
        !session.refs.timeouts.current.has(id)
      ) {
        // Retry once. Further failures stay visibly unsaved until the next edit or Save.
        session.refs.timeouts.current.set(
          id,
          setTimeout(() => {
            void save(id);
          }, 5000),
        );
      }
    },
    [session, save, dirty],
  );

  const schedule = useCallback(
    (id: string, delay: number) => {
      if (scope !== PageScope.PUBLISHING) return;
      clearTimeout(session.refs.timeouts.current.get(id));
      session.refs.timeouts.current.set(
        id,
        setTimeout(() => {
          void performAutoSaveForPost(id);
        }, delay),
      );
    },
    [session, scope, performAutoSaveForPost],
  );

  const setDescriptionDraft = useCallback(
    (value: string) => {
      setDescriptionState(value);
      session.refs.currentDescriptions.current.set(postId, value);
      schedule(postId, 5000);
    },
    [session, postId, schedule],
  );
  const setLabelDraft = useCallback(
    (value: string) => {
      setLabelState(value);
      session.refs.currentLabels.current.set(postId, value);
      schedule(postId, 5000);
    },
    [session, postId, schedule],
  );
  const setChildDescription = useCallback(
    (id: string, value: string) => {
      session.refs.currentDescriptions.current.set(id, value);
      setChildDescriptions((prev) => new Map(prev).set(id, value));
      schedule(id, 3000);
    },
    [session, schedule],
  );

  const hasChanges = useCallback(
    (id: string) => session.pending.has(id) || dirty(id),
    [session, dirty],
  );
  const flushDrafts = useCallback(async () => {
    if (scope !== PageScope.PUBLISHING) return true;
    if (!session.active) return false;
    const ids = [postId, ...(post?.children ?? []).map((child) => child.id)];
    while (ids.some(hasChanges)) {
      const results = await Promise.all(ids.filter(hasChanges).map(save));
      if (results.includes(false) || !session.active) return false;
    }
    return true;
  }, [session, post, postId, scope, save, hasChanges]);

  // Keep the last session's callbacks until cleanup has drained its pending edits.
  // use-effect-audit: ignore subscribes to browser events
  useEffect(() => {
    if (scope !== PageScope.PUBLISHING) return;
    session.active = true;
    const timers = session.refs.timeouts.current;
    const ids = session.refs.currentDescriptions.current;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!Array.from(ids.keys()).some(hasChanges)) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      session.active = false;
      window.removeEventListener('beforeunload', beforeUnload);
      for (const timeout of timers.values()) clearTimeout(timeout);
      timers.clear();
      for (const id of ids.keys()) if (hasChanges(id)) void save(id);
    };
  }, [session, scope, hasChanges, save]);

  return {
    adoptSavedText,
    autoSaveRefs: session.refs,
    childDescriptions,
    flushDrafts,
    updateDescriptionRefs,
    updateLabelRefs,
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
