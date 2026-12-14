'use client';

import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type { StudioPlaygroundJob } from '@genfeedai/contracts/interfaces/studio/studio-playground.interface';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { useCallback } from 'react';

export interface UseStudioPreviewNavigationParams {
  focusReturnRef: MutableRefObject<HTMLElement | null>;
  focusedScopeKey: string;
  galleryScrollRef: MutableRefObject<HTMLDivElement | null>;
  handleAttachGeneratedReference: (
    ingredient: IIngredient,
    targetType: 'image' | 'video',
  ) => void;
  revealInspector: (() => void) | undefined;
  selectedJobId: string | null;
  setFocusedScope: Dispatch<SetStateAction<string | null>>;
  setSelectedJobId: (id: string | null) => void;
}

/**
 * Selecting a card, opening and closing the inspector and the focused
 * preview modal (with focus returned to its opener), and remixing a result.
 */
export function useStudioPreviewNavigation({
  focusReturnRef,
  focusedScopeKey,
  galleryScrollRef,
  handleAttachGeneratedReference,
  revealInspector,
  selectedJobId,
  setFocusedScope,
  setSelectedJobId,
}: UseStudioPreviewNavigationParams) {
  const handleSelectJob = useCallback(
    (job: StudioPlaygroundJob) => {
      setSelectedJobId(job.id);
      // Selecting a different card opens its inspector through the selection
      // effect; re-clicking the selected card must reveal a collapsed panel.
      if (job.id === selectedJobId) revealInspector?.();
    },
    [revealInspector, selectedJobId, setSelectedJobId],
  );
  const handleCloseInspector = useCallback(() => {
    setSelectedJobId(null);
    setFocusedScope(null);
  }, [setSelectedJobId, setFocusedScope]);
  const handleOpenFocusedPreview = useCallback(() => {
    focusReturnRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setFocusedScope(focusedScopeKey);
  }, [focusedScopeKey, setFocusedScope, focusReturnRef]);
  const handleCloseFocusedPreview = useCallback(() => {
    setFocusedScope(null);
    // The opener sits in the inspector, which remounts once the modal closes.
    requestAnimationFrame(() => {
      const returnTarget = focusReturnRef.current?.isConnected
        ? focusReturnRef.current
        : (document.querySelector<HTMLElement>(
            '[data-testid="studio-open-focused-preview"]',
          ) ?? galleryScrollRef.current);
      returnTarget?.focus({ preventScroll: true });
    });
  }, [setFocusedScope, galleryScrollRef, focusReturnRef]);
  // Remix feeds a finished image back into the composer as an image
  // reference. Videos are not offered: a video reference is dropped again by
  // any model without video-reference support, including Auto.
  const handleRemixJob = useCallback(
    (job: StudioPlaygroundJob) => {
      if (job.ingredient && job.type === 'image') {
        handleAttachGeneratedReference(job.ingredient, 'image');
      }
    },
    [handleAttachGeneratedReference],
  );
  return {
    handleCloseFocusedPreview,
    handleCloseInspector,
    handleOpenFocusedPreview,
    handleRemixJob,
    handleSelectJob,
  };
}
