'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { Text } from '@ui/typography/text';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import IngredientVersionHistory from '@/components/ingredients/inspector/IngredientVersionHistory';
import {
  studioAssetAccessibleLabel,
  studioIngredientAccessibleLabel,
} from '@/features/studio/playground/utils/studio-playground-recipe';
import type { StudioInspectorHistoryPanelProps } from '@/features/studio/props/studio-playground-inspector.props';

/**
 * The versions of the asset (the same list as the Library inspector), the other
 * generations of the same run, and the assets made from this one.
 */
export default function StudioInspectorHistoryPanel({
  childAssets,
  ingredientId,
  isLoading,
  onSelect,
  siblingJobs,
}: StudioInspectorHistoryPanelProps): ReactElement {
  const untitledLabel = useTranslations('ui.assetLabel')('untitled');
  const translate = useTranslations('pages.studioPlayground');
  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      {ingredientId ? (
        <IngredientVersionHistory ingredientId={ingredientId} />
      ) : null}
      {siblingJobs.length === 0 && childAssets.length === 0 && !isLoading ? (
        <p className="text-xs text-muted-foreground">
          {translate('inspector.emptyHistory')}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {siblingJobs.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <Text as="p" variant="eyebrow">
                {translate('inspector.runSiblings')}
              </Text>
              <ul className="flex flex-col gap-1">
                {siblingJobs.map((sibling) => (
                  <li key={sibling.id}>
                    <Button
                      label={studioAssetAccessibleLabel(sibling, untitledLabel)}
                      onClick={() => onSelect(sibling)}
                      size={ButtonSize.SM}
                      variant={ButtonVariant.LINK}
                      withWrapper={false}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {isLoading ? (
            <p className="text-xs text-muted-foreground">
              {translate('inspector.loading')}
            </p>
          ) : childAssets.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <Text as="p" variant="eyebrow">
                {translate('inspector.childAssets')}
              </Text>
              <ul className="flex flex-col gap-1">
                {childAssets.map((child) => (
                  <li
                    className="truncate text-xs text-foreground/80"
                    key={child.id}
                  >
                    {studioIngredientAccessibleLabel(child, untitledLabel)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
