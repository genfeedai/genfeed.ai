'use client';

import { AppAssetCatalogBoundary } from '@app-i18n/AppGlobalModalIntlBoundary';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  IIngredient,
  IPaginatedResponse,
} from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { IngredientsService } from '@services/content/ingredients.service';
import { useTranslations } from 'next-intl';
import IngredientsMediaGrid, {
  IngredientsMediaGridSkeleton,
  SIDE_PANEL_COLUMN_WIDTH,
} from '@/components/ingredients/list/media-grid/IngredientsMediaGrid';
import { useIngredientSidebar } from '@/hooks/ui/ingredient/use-ingredient-sidebar/use-ingredient-sidebar';
import SidePanelList from '../SidePanelList';

const ASSET_LIMIT = 24;
const NO_ASSETS: IIngredient[] = [];

/** The brand's newest assets. One opens in Details, in front of this tab. */
export default function AssetsTab() {
  const translate = useTranslations('common.sidePanel');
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

  return (
    <SidePanelList
      emptyTitle={translate('empty.assets')}
      isEmpty={items.length === 0}
      isError={isError && items.length === 0}
      isLoading={isPending}
      onRetry={() => void refetch()}
      skeleton={
        <IngredientsMediaGridSkeleton
          minColumnWidth={SIDE_PANEL_COLUMN_WIDTH}
        />
      }
      viewAll={{
        href: href(APP_ROUTES.LIBRARY.ASSETS),
        label: translate('viewAll.library'),
      }}
    >
      <AppAssetCatalogBoundary>
        <IngredientsMediaGrid
          isLoading={false}
          isTimeGroupingEnabled={false}
          items={items}
          minColumnWidth={SIDE_PANEL_COLUMN_WIDTH}
          onClickIngredient={openIngredientSidebar}
        />
      </AppAssetCatalogBoundary>
    </SidePanelList>
  );
}
