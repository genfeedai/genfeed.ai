import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type { MasonryActionStates } from '@genfeedai/contracts/interfaces/hooks/hooks.interface';
import type { IngredientsService } from '@genfeedai/services/content/ingredients.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import type { Dispatch, SetStateAction } from 'react';
import { useCallback } from 'react';

interface UseIngredientRestoreParams {
  getIngredientsService: () => Promise<Pick<IngredientsService, 'bulkRestore'>>;
  onRefresh?: () => void | Promise<void>;
  /** Runs, in place of onRefresh, once the asset is out of Trash. */
  onRestored?: (ingredient: IIngredient) => void;
  setActionStates: Dispatch<SetStateAction<MasonryActionStates>>;
}

/** Takes one asset back out of Trash. */
export function useIngredientRestore({
  getIngredientsService,
  onRefresh,
  onRestored,
  setActionStates,
}: UseIngredientRestoreParams) {
  return useCallback(
    async (ingredient: IIngredient) => {
      const notificationsService = NotificationsService.getInstance();
      const url = 'POST /ingredients/restore';
      setActionStates((prev) => ({ ...prev, isRestoring: true }));

      try {
        const service = await getIngredientsService();
        const { restored } = await service.bulkRestore([ingredient.id]);
        if (!restored.includes(ingredient.id)) {
          notificationsService.error('This item can’t be restored');
          return;
        }

        logger.info(`${url} success`);
        notificationsService.success('Restored from Trash');
        if (onRestored) {
          onRestored(ingredient);
        } else {
          await onRefresh?.();
        }
      } catch (error: unknown) {
        logger.error(`${url} failed`, error);
        notificationsService.error('Failed to restore ingredient');
      } finally {
        setActionStates((prev) => ({ ...prev, isRestoring: false }));
      }
    },
    [getIngredientsService, onRefresh, onRestored, setActionStates],
  );
}
