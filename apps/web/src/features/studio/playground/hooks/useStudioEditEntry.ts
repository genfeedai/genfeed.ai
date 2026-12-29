'use client';

import { IngredientCategory } from '@genfeedai/contracts';
import type { PromptEditorDocumentSeed } from '@genfeedai/props/prompt-bars/prompt-editor.props';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import type { useStudioContinuation } from '@/features/studio/playground/hooks/useStudioContinuation';
import {
  EMPTY_ATTACHMENTS,
  toContentReference,
  warnForImageEditEntry,
} from '@/features/studio/playground/utils/studio-content-references';
import { imageEditEntryForAsset } from '@/features/studio/playground/utils/studio-image-edit-entry';
import {
  openStudioPromptEntry,
  parseStudioPromptEntry,
} from '@/features/studio/playground/utils/studio-prompt-entry';
import type { StudioWorkspaceScope } from '@/features/studio/props/studio-playground-workspace.props';

export interface UseStudioEditEntryParams
  extends Pick<
    StudioWorkspaceScope,
    | 'applyTypeSettings'
    | 'brandId'
    | 'clearAttachments'
    | 'clearCrunRestore'
    | 'crunRestoreEpochRef'
    | 'crunRestoreScopeRef'
    | 'getIngredientsService'
    | 'isMountedRef'
    | 'notificationsService'
    | 'restoredRolesRef'
    | 'setContentReferences'
    | 'setPrompt'
    | 'setRestoredAttachments'
    | 'setType'
    | 'translate'
  > {
  isDraftLoaded: boolean;
  isHydrated: boolean;
  setAgentPromptSeed: (seed: null) => void;
  setDocumentSeed: (seed: PromptEditorDocumentSeed) => void;
  prepareContinuation: ReturnType<
    typeof useStudioContinuation
  >['prepareContinuation'];
}

/**
 * A Library entry into the composer, offered once the saved draft is known and
 * applied only after the creator confirms replacing it. The entry is consumed
 * so a reload restores the draft.
 *
 * - "Edit image" (`?editImage=<id>`): the asset becomes the edit source.
 * - "Use" on a Library prompt (`?prompt=...&type=video`): the composer opens
 *   with the prompt filled in. Nothing is generated.
 */
export function useStudioEditEntry({
  applyTypeSettings,
  brandId,
  clearAttachments,
  clearCrunRestore,
  crunRestoreEpochRef,
  crunRestoreScopeRef,
  getIngredientsService,
  isDraftLoaded,
  isHydrated,
  isMountedRef,
  notificationsService,
  prepareContinuation,
  restoredRolesRef,
  setAgentPromptSeed,
  setContentReferences,
  setDocumentSeed,
  setPrompt,
  setRestoredAttachments,
  setType,
  translate,
}: UseStudioEditEntryParams): void {
  const searchParams = useSearchParams();
  const editSourceQueryId = searchParams.get('editImage');
  const promptQuery = searchParams.get('prompt');
  const promptTypeQuery = searchParams.get('type');
  const promptEntryRef = useRef<string | null>(null);
  const translateRef = useRef(translate);
  translateRef.current = translate;
  const untitledLabel = useTranslations('ui.assetLabel')('untitled');
  const untitledLabelRef = useRef(untitledLabel);
  untitledLabelRef.current = untitledLabel;
  const prepareContinuationRef = useRef(prepareContinuation);
  prepareContinuationRef.current = prepareContinuation;
  const editEntryRef = useRef<string | null>(null);
  // use-effect-audit: ignore abortable request
  useEffect(() => {
    if (!isHydrated || !brandId || !isDraftLoaded) return;
    const promptEntry = promptQuery
      ? parseStudioPromptEntry(
          new URLSearchParams({
            prompt: promptQuery,
            ...(promptTypeQuery ? { type: promptTypeQuery } : {}),
          }),
        )
      : null;
    if (promptEntry) {
      const promptKey = `${brandId}:${promptEntry.text}`;
      if (promptEntryRef.current === promptKey) return;
      promptEntryRef.current = promptKey;
      openStudioPromptEntry({
        entry: promptEntry,
        prepareContinuation: prepareContinuationRef.current,
        setAgentPromptSeed,
        setDocumentSeed,
        setType,
      });
      return;
    }
    const sourceId = editSourceQueryId;
    if (!sourceId || editEntryRef.current === `${brandId}:${sourceId}`) return;
    editEntryRef.current = `${brandId}:${sourceId}`;
    const epoch = crunRestoreEpochRef.current;
    const scope = crunRestoreScopeRef.current;
    const abortController = new AbortController();
    let isOffered = false;
    const isCurrent = () =>
      !abortController.signal.aborted &&
      isMountedRef.current &&
      epoch === crunRestoreEpochRef.current &&
      scope === crunRestoreScopeRef.current;
    void getIngredientsService()
      .then(async (service) => {
        if (!isCurrent()) return;
        const [ingredient] = await service.findByIds([sourceId]);
        if (!isCurrent()) return;
        if (
          !ingredient ||
          ingredient.id !== sourceId ||
          ingredient.brandId !== brandId ||
          ingredient.isDeleted ||
          ingredient.category !== IngredientCategory.IMAGE
        )
          throw new Error('Editing source not found in this brand.');
        const reference = toContentReference(
          ingredient,
          'editSource',
          untitledLabelRef.current,
        );
        if (!reference) throw new Error('Editing source has no preview.');
        // The entry is consumed once offered: a reload restores whichever
        // draft the creator kept instead of asking again.
        const url = new URL(window.location.href);
        url.searchParams.delete('editImage');
        window.history.replaceState(null, '', url);
        isOffered = true;
        prepareContinuationRef.current(() => {
          clearCrunRestore();
          clearAttachments();
          setRestoredAttachments(EMPTY_ATTACHMENTS);
          restoredRolesRef.current.clear();
          setContentReferences([reference]);
          setType('image-edit');
          setPrompt('');
          const entry = imageEditEntryForAsset(ingredient);
          applyTypeSettings('image-edit', entry.patch);
          warnForImageEditEntry(
            entry,
            {
              model: (model) =>
                translateRef.current('editImage.modelFallback', { model }),
              ratio: (ratio) =>
                translateRef.current('editImage.aspectRatioFallback', {
                  ratio,
                }),
            },
            (message) => notificationsService.warning(message),
          );
        });
      })
      .catch((error: unknown) => {
        if (isCurrent())
          notificationsService.error(
            getJsonApiErrorMessage(error, 'Editing source unavailable.'),
          );
      });
    return () => {
      abortController.abort();
      // Re-offering after the source is applied would find a non-empty
      // composer and ask "Replace your draft?" about the entry itself.
      if (!isOffered) editEntryRef.current = null;
    };
  }, [
    isHydrated,
    isDraftLoaded,
    brandId,
    editSourceQueryId,
    promptQuery,
    promptTypeQuery,
    setAgentPromptSeed,
    setDocumentSeed,
    getIngredientsService,
    clearAttachments,
    clearCrunRestore,
    setType,
    applyTypeSettings,
    notificationsService,
    setRestoredAttachments,
    setContentReferences,
    crunRestoreScopeRef.current,
    setPrompt,
    restoredRolesRef.current.clear,
    isMountedRef.current,
    crunRestoreEpochRef.current,
  ]);
}
