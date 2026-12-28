'use client';

import { formatEnumLabel } from '@genfeedai/contracts';
import { resolveIngredientAspectRatio } from '@genfeedai/utils/media/ingredient-aspect-ratio.util';
import {
  getIngredientDisplayLabel,
  isVideoIngredient,
} from '@genfeedai/utils/media/ingredient-type.util';
import LibraryGrid from '@ui/content/library-picker/LibraryGrid';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import { useIngredientSidebar } from '@/hooks/ui/ingredient/use-ingredient-sidebar/use-ingredient-sidebar';
import type { AssetGridProps } from '@/props/ingredients/asset-grid.props';

/** Assets in the side panel, as the Library shows them; one opens in Details. */
export default function AssetGrid({
  ariaLabel,
  assets,
  isCompact,
}: AssetGridProps) {
  const untitled = useTranslations('ui.assetLabel')('untitled');
  const { openIngredientSidebar } = useIngredientSidebar();
  const assetsById = useMemo(
    () => new Map(assets.map((asset) => [asset.id, asset])),
    [assets],
  );
  const items = useMemo(
    () =>
      assets.map((asset) => ({
        aspectRatio:
          resolveIngredientAspectRatio(asset) ??
          (isVideoIngredient(asset) ? '9 / 16' : 1),
        id: asset.id,
        kind: formatEnumLabel(asset.category) ?? '',
        title: getIngredientDisplayLabel(asset) || untitled,
      })),
    [assets, untitled],
  );

  return (
    <LibraryGrid
      ariaLabel={ariaLabel}
      isCompact={isCompact}
      items={items}
      onSelect={({ id }) => {
        const asset = assetsById.get(id);
        if (asset) {
          openIngredientSidebar(asset);
        }
      }}
      renderPreview={({ id }) => (
        <IngredientThumbnail
          alt=""
          className="object-cover"
          ingredient={assetsById.get(id)}
          sizes="200px"
        />
      )}
    />
  );
}
