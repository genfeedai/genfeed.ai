'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { formatEnumLabel } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  IIngredient,
  IPaginatedResponse,
} from '@genfeedai/contracts/interfaces';
import { resolveIngredientAspectRatio } from '@genfeedai/utils/media/ingredient-aspect-ratio.util';
import {
  getIngredientDisplayLabel,
  isVideoIngredient,
} from '@genfeedai/utils/media/ingredient-type.util';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { IngredientsService } from '@services/content/ingredients.service';
import LibraryGrid from '@ui/content/library-picker/LibraryGrid';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import { useIngredientSidebar } from '@/hooks/ui/ingredient/use-ingredient-sidebar/use-ingredient-sidebar';
import SidePanelList from '../SidePanelList';

const ASSET_LIMIT = 24;
const NO_ASSETS: IIngredient[] = [];

/** The brand's newest assets. One opens in Details, in front of this tab. */
export default function AssetsTab() {
  const translate = useTranslations('common.sidePanel');
  const untitled = useTranslations('ui.assetLabel')('untitled');
  const { href } = useOrgUrl();
  const { openIngredientSidebar } = useIngredientSidebar();
  const { brandId, organizationId } = useBrand();
  const { data, isError, isPending, refetch } = useAuthedQuery<
    IngredientsService,
    IPaginatedResponse<IIngredient>
  >({
    enabled: Boolean(brandId),
    queryFn: (service, signal) =>
      service.findAllPage(
        { brandId, limit: ASSET_LIMIT, page: 1, sort: 'createdAt: -1' },
        signal,
      ),
    queryKey: ['side-panel-assets', organizationId, brandId],
    service: (token: string) => IngredientsService.getInstance(token),
  });
  const items = data?.items ?? NO_ASSETS;
  const itemsById = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items],
  );
  const gridItems = useMemo(
    () =>
      items.map((item) => ({
        aspectRatio:
          resolveIngredientAspectRatio(item) ??
          (isVideoIngredient(item) ? '9 / 16' : 1),
        id: item.id,
        kind: formatEnumLabel(item.category) ?? '',
        title: getIngredientDisplayLabel(item) || untitled,
      })),
    [items, untitled],
  );

  return (
    <SidePanelList
      emptyTitle={translate('empty.assets')}
      isEmpty={items.length === 0}
      isError={isError && items.length === 0}
      isLoading={isPending}
      onRetry={() => void refetch()}
      viewAll={{
        href: href(APP_ROUTES.LIBRARY.ASSETS),
        label: translate('viewAll.library'),
      }}
    >
      <LibraryGrid
        ariaLabel={translate('tabs.assets')}
        items={gridItems}
        onSelect={({ id }) => {
          const ingredient = itemsById.get(id);
          if (ingredient) {
            openIngredientSidebar(ingredient);
          }
        }}
        renderPreview={({ id }) => (
          <IngredientThumbnail
            alt=""
            className="object-cover"
            ingredient={itemsById.get(id)}
            sizes="200px"
          />
        )}
      />
    </SidePanelList>
  );
}
