'use client';

import type {
  ILibraryAssetMoveResult,
  ILibraryAssetMoveTargetOrganization,
} from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { IngredientsService } from '@services/content/ingredients.service';
import { logger } from '@services/core/logger.service';
import { useCallback, useState } from 'react';
import { dispatchLibraryAssetsRefresh } from '@/features/ingredients/hooks/library-assets-refresh';

/**
 * Move Library assets to a brand of this organization or of another one the
 * member belongs to (#13016). The brands come grouped by organization, read
 * when the picker opens. The server moves each asset on its own and reports
 * every asset as moved or refused; `null` means the request itself failed.
 */
export function useLibraryBrandMove() {
  const [isMoving, setIsMoving] = useState(false);
  const [isLoadingTargets, setIsLoadingTargets] = useState(false);
  const [hasTargetsError, setHasTargetsError] = useState(false);
  const [organizations, setOrganizations] = useState<
    ILibraryAssetMoveTargetOrganization[]
  >([]);
  const getIngredientsService = useAuthedService((token: string) =>
    IngredientsService.getInstance(token),
  );

  const loadTargets = useCallback(async (): Promise<void> => {
    setIsLoadingTargets(true);
    setHasTargetsError(false);
    try {
      const service = await getIngredientsService();
      const targets = await service.findMoveTargets();
      setOrganizations(targets.organizations);
    } catch (error: unknown) {
      logger.error('Failed to load Library move targets', error);
      setHasTargetsError(true);
    } finally {
      setIsLoadingTargets(false);
    }
  }, [getIngredientsService]);

  const moveToBrand = useCallback(
    async (
      ingredientIds: readonly string[],
      targetBrandId: string,
    ): Promise<ILibraryAssetMoveResult | null> => {
      setIsMoving(true);
      try {
        const service = await getIngredientsService();
        const result = await service.moveToBrand(
          [...ingredientIds],
          targetBrandId,
        );
        if (result.moved.length > 0) {
          // The moved assets left this brand: the list is read again.
          dispatchLibraryAssetsRefresh({ isListRefresh: true });
        }
        return result;
      } catch (error: unknown) {
        logger.error('Failed to move Library assets to a brand', error);
        return null;
      } finally {
        setIsMoving(false);
      }
    },
    [getIngredientsService],
  );

  return {
    hasTargetsError,
    isLoadingTargets,
    isMoving,
    loadTargets,
    moveToBrand,
    organizations,
  };
}
