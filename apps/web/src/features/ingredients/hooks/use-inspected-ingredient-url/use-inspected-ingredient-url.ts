import type { IIngredient } from '@genfeedai/contracts/interfaces';
import {
  readSelectedIdParam,
  writeSelectedIdParam,
} from '@hooks/ui/use-selected-id-param/use-selected-id-param';
import { useMemo, useRef } from 'react';

/**
 * The asset the library inspector shows lives in the URL as `?selected=<id>`.
 * The address's id waits in `pendingId` until the grid has loaded that asset;
 * the first asset the person opens replaces it.
 */
export function useInspectedIngredientUrl(): {
  remember: (id: string) => void;
  /** The asset to put in the inspector: the open one refreshed, or the address's. */
  resolve: (
    ingredients: readonly IIngredient[],
    open: IIngredient | null,
  ) => IIngredient | null;
} {
  const pendingIdRef = useRef<string | null | undefined>(undefined);
  if (pendingIdRef.current === undefined) {
    pendingIdRef.current = readSelectedIdParam();
  }

  return useMemo(() => {
    const consume = () => {
      pendingIdRef.current = null;
    };
    return {
      remember: (id: string) => {
        consume();
        writeSelectedIdParam(id);
      },
      resolve: (ingredients, open) => {
        const id = open?.id ?? pendingIdRef.current;
        const current = ingredients.find((ingredient) => ingredient.id === id);
        if (!current || current === open) {
          return null;
        }
        consume();
        return current;
      },
    };
  }, []);
}
