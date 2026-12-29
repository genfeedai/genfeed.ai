'use client';

import {
  AssetScope,
  BRAND_SHARED_MEDIA_CATEGORIES,
} from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { useCanManageAsset } from '@genfeedai/hooks/ui/ingredient/use-can-manage-asset/use-can-manage-asset';
import { IngredientsService } from '@genfeedai/services/content/ingredients.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { useSyncedState } from '@hooks/utils/use-synced-state/use-synced-state';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import MediaAccessSelect from '@/components/assets/MediaAccessSelect';
import { dispatchLibraryAssetsRefresh } from '@/features/ingredients/hooks/library-assets-refresh';

/**
 * "Who can see this" in the asset's details. Its creator and organization
 * admins choose; everyone else on the brand reads the current answer.
 */
export default function IngredientAccessControl({
  ingredient,
}: {
  ingredient: IIngredient;
}) {
  const translate = useTranslations('ui.mediaAccess');
  const canManage = useCanManageAsset(ingredient);
  const [scope, setScope] = useSyncedState<AssetScope>(
    ingredient.scope ?? AssetScope.USER,
  );
  const [isSaving, setIsSaving] = useState(false);
  const getIngredientsService = useAuthedService((token: string) =>
    IngredientsService.getInstance(token),
  );

  if (!BRAND_SHARED_MEDIA_CATEGORIES.includes(ingredient.category)) {
    return null;
  }

  const handleChange = async (next: AssetScope): Promise<void> => {
    const previous = scope;
    setScope(next);
    setIsSaving(true);
    try {
      const service = await getIngredientsService();
      await service.patch(ingredient.id, { scope: next });
      dispatchLibraryAssetsRefresh({ isListRefresh: true });
    } catch (error: unknown) {
      setScope(previous);
      logger.error('Failed to change who can see an asset', {
        error,
        ingredientId: ingredient.id,
      });
      NotificationsService.getInstance().error(translate('failed'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <Text as="dt" variant="eyebrow" className="shrink-0">
        {translate('label')}
      </Text>
      <dd className="min-w-0 truncate text-right text-xs text-foreground/80">
        {canManage ? (
          <MediaAccessSelect
            isDisabled={isSaving}
            onChange={(next) => void handleChange(next)}
            value={scope}
          />
        ) : (
          translate(`options.${scope}`)
        )}
      </dd>
    </div>
  );
}
