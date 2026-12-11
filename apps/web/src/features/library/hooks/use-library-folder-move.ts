'use client';

import { LIBRARY_ASSETS_REFRESH_EVENT } from '@genfeedai/contracts/constants';
import type { IFolder } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { IngredientsService } from '@services/content/ingredients.service';
import { logger } from '@services/core/logger.service';
import { useCallback, useState } from 'react';

/** Requests in flight at once, so a big selection does not flood the API. */
const MOVE_CONCURRENCY = 6;

export interface LibraryFolderMoveOutcome {
  failed: number;
  moved: number;
}

/**
 * Move assets into a folder, or out of any folder with `null` (All assets).
 * One asset (a drop on the sidebar) and a whole selection take the same path.
 * The caller tells the member what happened, because this hook runs in the
 * app shell, where the Library message catalog is not loaded.
 * Each asset is its own request, so tenant and brand checks stay per asset and
 * one failure never undoes the rest.
 */
export function useLibraryFolderMove() {
  const [isMoving, setIsMoving] = useState(false);
  const getIngredientsService = useAuthedService((token: string) =>
    IngredientsService.getInstance(token),
  );

  const moveToFolder = useCallback(
    async (
      ingredientIds: readonly string[],
      folder: IFolder | null,
    ): Promise<LibraryFolderMoveOutcome> => {
      const outcome: LibraryFolderMoveOutcome = { failed: 0, moved: 0 };
      setIsMoving(true);
      try {
        const service = await getIngredientsService();
        const queue = [...ingredientIds];
        const worker = async (): Promise<void> => {
          for (let id = queue.shift(); id; id = queue.shift()) {
            try {
              await service.moveToFolder(id, folder?.id ?? null);
              outcome.moved += 1;
            } catch (error: unknown) {
              logger.error('Failed to move Library asset', error);
              outcome.failed += 1;
            }
          }
        };
        await Promise.all(
          Array.from(
            { length: Math.min(MOVE_CONCURRENCY, queue.length) },
            worker,
          ),
        );
      } catch (error: unknown) {
        logger.error('Failed to move Library assets', error);
        outcome.failed = ingredientIds.length - outcome.moved;
      } finally {
        setIsMoving(false);
      }

      if (outcome.moved > 0) {
        window.dispatchEvent(new Event(LIBRARY_ASSETS_REFRESH_EVENT));
      }

      return outcome;
    },
    [getIngredientsService],
  );

  return { isMoving, moveToFolder };
}
