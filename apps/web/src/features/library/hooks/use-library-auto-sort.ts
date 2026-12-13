'use client';

import type {
  ILibraryAutoSortApplyGroup,
  ILibraryAutoSortApplyResult,
  ILibraryAutoSortSuggestion,
  ILibraryAutoSortUndoRequest,
  ILibraryAutoSortUndoResult,
} from '@genfeedai/contracts/api-types/contracts';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { IngredientsService } from '@services/content/ingredients.service';
import { logger } from '@services/core/logger.service';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { dispatchLibraryAssetsRefresh } from '@/features/ingredients/hooks/library-assets-refresh';
import { LIBRARY_FOLDERS_QUERY_KEY } from '@/features/library/hooks/use-library-folders';

/**
 * Library auto-sort (#13075): ask for a folder per unfiled image, file the
 * ones the member keeps, and undo that filing. Every call resolves to `null`
 * when the request itself failed; the caller tells the member.
 */
export function useLibraryAutoSort() {
  const [isSuggesting, setIsSuggesting] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const queryClient = useQueryClient();
  const getIngredientsService = useAuthedService((token: string) =>
    IngredientsService.getInstance(token),
  );

  /** Moved assets leave the unfiled list; created or removed folders change the sidebar. */
  const refreshLibrary = useCallback(async (): Promise<void> => {
    dispatchLibraryAssetsRefresh({ isListRefresh: true });
    await queryClient.invalidateQueries({
      queryKey: [LIBRARY_FOLDERS_QUERY_KEY],
    });
  }, [queryClient]);

  const suggest =
    useCallback(async (): Promise<ILibraryAutoSortSuggestion | null> => {
      setIsSuggesting(true);
      try {
        const service = await getIngredientsService();
        return await service.autoSortSuggest();
      } catch (error: unknown) {
        logger.error('Failed to suggest Library folders', error);
        return null;
      } finally {
        setIsSuggesting(false);
      }
    }, [getIngredientsService]);

  const apply = useCallback(
    async (
      groups: ILibraryAutoSortApplyGroup[],
    ): Promise<ILibraryAutoSortApplyResult | null> => {
      setIsApplying(true);
      try {
        const service = await getIngredientsService();
        const result = await service.autoSortApply(groups);
        await refreshLibrary();
        return result;
      } catch (error: unknown) {
        logger.error('Failed to apply Library auto-sort', error);
        return null;
      } finally {
        setIsApplying(false);
      }
    },
    [getIngredientsService, refreshLibrary],
  );

  const undo = useCallback(
    async (
      request: ILibraryAutoSortUndoRequest,
    ): Promise<ILibraryAutoSortUndoResult | null> => {
      try {
        const service = await getIngredientsService();
        const result = await service.autoSortUndo(request);
        await refreshLibrary();
        return result;
      } catch (error: unknown) {
        logger.error('Failed to undo Library auto-sort', error);
        return null;
      }
    },
    [getIngredientsService, refreshLibrary],
  );

  return { apply, isApplying, isSuggesting, suggest, undo };
}
