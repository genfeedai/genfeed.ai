'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { LIBRARY_ASSET_QUERY_KEY } from '@genfeedai/contracts/constants';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { usePageScope } from '@hooks/navigation/use-page-scope/use-page-scope';
import { writeSelectedIdParam } from '@hooks/ui/use-selected-id-param/use-selected-id-param';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { IngredientsService } from '@services/content/ingredients.service';
import { logger } from '@services/core/logger.service';
import { Alert, AlertDescription } from '@ui/primitives/alert';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { readRelationshipId } from '@/features/library-remix/library-remix-reference';
import { useIngredientSidebar } from '@/hooks/ui/ingredient/use-ingredient-sidebar/use-ingredient-sidebar';

const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9_-]{1,200}$/;

// A link opened straight from another page races auth, brand and organization
// settling: the first lookup can fail for a reason that clears a moment later.
// Retry quietly and keep the neutral "opening" state instead of flashing the
// unavailable error before the real answer arrives.
const LOOKUP_RETRY_DELAYS_MS = [400, 1200];

type LinkedIngredient = Awaited<
  ReturnType<IngredientsService['findByIds']>
>[number];

/**
 * Opens the `?asset=` Library asset in the sidebar. The lookup is cached per
 * organization and asset, so following the same link again opens the asset at
 * once and refreshes the record in the background. The record is checked
 * against the current scope on every render: a brand page opens only that
 * brand's assets, the organization Library any brand's, and never another
 * organization's.
 */
export default function AssetDeepLink() {
  const translate = useTranslations('pages.library.assetDeepLink');
  const assetId = useSearchParams().get(LIBRARY_ASSET_QUERY_KEY);
  const { brandId, isReady, organizationId } = useBrand();
  // The organization Library spans every brand, so only a brand page pins the
  // linked asset to one.
  const isBrandScoped = usePageScope() !== 'org';
  const { closeIngredientSidebar, openIngredientSidebar } =
    useIngredientSidebar();
  const isSafeId = assetId !== null && SAFE_IDENTIFIER_PATTERN.test(assetId);
  // Scope still settling: wait for it rather than reporting the asset gone.
  const isScopeReady =
    isReady && Boolean(organizationId) && (!isBrandScoped || Boolean(brandId));
  const isLookupEnabled = isSafeId && isScopeReady;

  const assetQuery = useAuthedQuery<
    IngredientsService,
    LinkedIngredient | null
  >({
    enabled: isLookupEnabled,
    queryFn: async (service, signal) => {
      // A lookup superseded while it waited for its token never reaches the API.
      signal.throwIfAborted();
      if (!assetId) return null;
      const [asset] = await service.findByIds([assetId], signal);
      return asset ?? null;
    },
    queryKey: ['library-asset', organizationId ?? null, assetId],
    retry: LOOKUP_RETRY_DELAYS_MS.length,
    retryDelay: (failureCount) =>
      LOOKUP_RETRY_DELAYS_MS[failureCount] ?? LOOKUP_RETRY_DELAYS_MS[0],
    service: (token: string) => IngredientsService.getInstance(token),
  });

  const ingredient = isLookupEnabled ? assetQuery.data : undefined;
  const isInScope = ingredient
    ? ingredient.id === assetId &&
      !ingredient.isDeleted &&
      (!isBrandScoped ||
        (ingredient.brandId ?? readRelationshipId(ingredient.brand)) ===
          brandId) &&
      (ingredient.organizationId ??
        readRelationshipId(ingredient.organization)) === organizationId
    : false;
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

  const lookupError = isLookupEnabled ? assetQuery.error : null;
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
    return (
      <Alert variant="destructive" icon={false}>
        <AlertDescription>{translate('unavailable')}</AlertDescription>
      </Alert>
    );
  }
  return <InlineMessage tone="muted">{translate('opening')}</InlineMessage>;
}
