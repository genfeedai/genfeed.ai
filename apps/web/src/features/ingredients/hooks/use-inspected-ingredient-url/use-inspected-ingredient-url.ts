import type { IIngredient } from '@genfeedai/contracts/interfaces';
import {
  readSelectedIdParam,
  writeSelectedIdParam,
} from '@hooks/ui/use-selected-id-param/use-selected-id-param';
import { useCallback, useState } from 'react';

/**
 * The asset the library inspector shows lives in the URL as `?selected=<id>`.
 * The address's id waits in `pendingId` until that asset has loaded; the first
 * asset the person opens replaces it.
 */
export function useInspectedIngredientUrl(): {
  /** The address's asset while it is still to be opened. */
  pendingId: string | null;
  remember: (id: string) => void;
  /** The asset to put in the inspector: the open one refreshed, or the address's. */
  resolve: (
    ingredients: readonly IIngredient[],
    open: IIngredient | null,
  ) => IIngredient | null;
} {
  const [pendingId, setPendingId] = useState(readSelectedIdParam);

  const remember = useCallback((id: string) => {
    setPendingId(null);
    writeSelectedIdParam(id);
  }, []);

  const resolve = useCallback(
    (ingredients: readonly IIngredient[], open: IIngredient | null) => {
      const id = open?.id ?? pendingId;
      const current = ingredients.find((ingredient) => ingredient.id === id);
      if (!current || current === open) {
        return null;
      }
      setPendingId(null);
      return current;
    },
    [pendingId],
  );

  return { pendingId, remember, resolve };
}
