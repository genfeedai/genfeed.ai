'use client';

import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import {
  ButtonSize,
  ButtonVariant,
  ContentRating,
  IngredientStatus,
} from '@genfeedai/contracts';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { IngredientsService } from '@genfeedai/services/content/ingredients.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { Button } from '@ui/primitives/button';
import {
  MEDIA_ACTION_GROUP,
  MEDIA_REVIEW_BUTTONS,
} from '@ui/styles/media-actions';
import { Check, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { dispatchLibraryAssetsRefresh } from '@/features/ingredients/hooks/library-assets-refresh';
import type { IngredientReviewActionsProps } from '@/props/content/ingredient.props';

export default function IngredientReviewActions({
  ingredient,
  onUpdated,
}: IngredientReviewActionsProps) {
  const translate = useTranslations('pages.library.review');
  const { selectedBrand, settings } = useBrand();
  const isMediaLocked = Boolean(
    selectedBrand?.isFleetEnabled &&
      ingredient.personaSlug &&
      ingredient.contentRating !== ContentRating.SFW &&
      !settings?.isFleetNsfwVisible,
  );
  const [isSaving, setIsSaving] = useState(false);
  const isSavingRef = useRef(false);
  const getService = useAuthedService((token: string) =>
    IngredientsService.getInstance(token),
  );

  if (
    isMediaLocked ||
    ![
      IngredientStatus.GENERATED,
      IngredientStatus.VALIDATED,
      IngredientStatus.DRAFT,
      IngredientStatus.UPLOADED,
    ].includes(ingredient.status)
  ) {
    return null;
  }

  const review = async (status: IngredientStatus) => {
    if (isSavingRef.current) return;
    isSavingRef.current = true;
    setIsSaving(true);
    try {
      const service = await getService();
      const updated = await service.patch(ingredient.id, { status });
      onUpdated(updated);
      // The owner applied the decision. Reloading page one drops older pages.
      dispatchLibraryAssetsRefresh({ isListRefresh: false });
    } catch (error) {
      logger.error('Failed to review Library asset', error);
      NotificationsService.getInstance().error(translate('saveFailed'));
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <div
      className={MEDIA_ACTION_GROUP}
      role="group"
      aria-label={translate('label')}
    >
      <Button
        ariaLabel={translate('approve')}
        tooltip={translate('approve')}
        icon={<Check className="size-4" />}
        className={MEDIA_REVIEW_BUTTONS.approve}
        size={ButtonSize.MICRO}
        variant={ButtonVariant.OVERLAY}
        withWrapper={false}
        isDisabled={
          isSaving || ingredient.status === IngredientStatus.VALIDATED
        }
        onClick={() => void review(IngredientStatus.VALIDATED)}
      />
      <Button
        ariaLabel={translate('reject')}
        tooltip={translate('reject')}
        icon={<X className="size-4" />}
        className={MEDIA_REVIEW_BUTTONS.reject}
        size={ButtonSize.MICRO}
        variant={ButtonVariant.OVERLAY}
        withWrapper={false}
        isDisabled={isSaving}
        onClick={() => void review(IngredientStatus.REJECTED)}
      />
    </div>
  );
}
