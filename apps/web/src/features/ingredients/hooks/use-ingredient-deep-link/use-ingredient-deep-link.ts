'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { LIBRARY_ASSET_QUERY_KEY } from '@genfeedai/contracts/constants';
import { writeSelectedIdParam } from '@hooks/ui/use-selected-id-param/use-selected-id-param';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { logger } from '@services/core/logger.service';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useScopedLibraryAsset } from '@/features/ingredients/hooks/use-library-asset/use-scoped-library-asset';
import { useIngredientSidebar } from '@/hooks/ui/ingredient/use-ingredient-sidebar/use-ingredient-sidebar';

/**
 * Opens the `?asset=` Library asset in the sidebar. The lookup is cached per
 * organization and asset, so following the same link again opens the asset at
 * once and refreshes the record in the background. The record is checked
 * against the current scope on every render: a brand page opens only that
 * brand's assets, the organization Library any brand's, and never another
 * organization's.
 */
export function useIngredientDeepLink() {
  const assetId = useSearchParams().get(LIBRARY_ASSET_QUERY_KEY);
  const { brandId, organizationId } = useBrand();
  const { closeIngredientSidebar, openIngredientSidebar } =
    useIngredientSidebar();
  const {
    error: lookupError,
    ingredient,
    isInScope,
    isSafeId,
  } = useScopedLibraryAsset(assetId);
  const openKey = `${organizationId}:${brandId}:${assetId}`;
  const [openedKey, setOpenedKey] = useState<string | null>(null);

  // Once the link is gone, the same asset can be linked again.
  useResetOnChange([assetId], () => {
    if (!assetId) setOpenedKey(null);
  });

  // use-effect-audit: ignore opens the shared inspector store once the linked asset resolves
  useEffect(() => {
    if (!ingredient || !isInScope || openedKey === openKey) return;
    openIngredientSidebar(ingredient);
    setOpenedKey(openKey);
    // Consume the link only after a scoped selection, keeping filters intact.
    writeSelectedIdParam(null, LIBRARY_ASSET_QUERY_KEY);
  }, [ingredient, isInScope, openIngredientSidebar, openKey, openedKey]);

  // A background refresh can find the opened asset deleted or moved out of
  // scope: close it and report it unavailable instead of keeping it open.
  // use-effect-audit: ignore closes the shared inspector store when the opened asset leaves scope
  useEffect(() => {
    if (ingredient === undefined || isInScope || openedKey !== openKey) return;
    closeIngredientSidebar();
    setOpenedKey(null);
  }, [closeIngredientSidebar, ingredient, isInScope, openKey, openedKey]);

  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (!lookupError) return;
    logger.warn('Could not open linked library asset', {
      error: lookupError,
      reportToSentry: false,
    });
  }, [lookupError]);

  if (!assetId || openedKey === openKey) return null;
  if (
    !isSafeId ||
    (ingredient !== undefined && !isInScope) ||
    (lookupError && !ingredient)
  ) {
    return 'unavailable';
  }
  return 'opening';
}
