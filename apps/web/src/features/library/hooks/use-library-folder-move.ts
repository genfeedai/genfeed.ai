'use client';

import { LIBRARY_ASSETS_REFRESH_EVENT } from '@genfeedai/contracts/constants';
import type { IFolder } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { IngredientsService } from '@services/content/ingredients.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useTranslations } from 'next-intl';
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
 * Each asset is its own request, so tenant and brand checks stay per asset and
 * one failure never undoes the rest.
 */
export function useLibraryFolderMove() {
  const translate = useTranslations('pages.library.folders');
  const [isMoving, setIsMoving] = useState(false);
  const getIngredientsService = useAuthedService((token: string) =>
    IngredientsService.getInstance(token),
  );

  const moveToFolder = useCallback(
    async (
      ingredientIds: readonly string[],
      folder: IFolder | null,
    ): Promise<LibraryFolderMoveOutcome> => {
      const notifications = NotificationsService.getInstance();
      const outcome: LibraryFolderMoveOutcome = { failed: 0, moved: 0 };
      const destination = folder?.label ?? translate('allAssets');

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

      if (outcome.failed > 0) {
        notifications.error(
          translate('moveFailed', {
            destination,
            failed: outcome.failed,
            moved: outcome.moved,
          }),
        );
      } else {
        notifications.success(
          translate('moved', { count: outcome.moved, destination }),
        );
      }
      if (outcome.moved > 0) {
        window.dispatchEvent(new Event(LIBRARY_ASSETS_REFRESH_EVENT));
      }

      return outcome;
    },
    [getIngredientsService, translate],
  );

  return { isMoving, moveToFolder };
}
