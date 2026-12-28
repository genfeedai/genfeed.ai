'use client';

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
import AssetGrid from '@/components/ingredients/asset-grid/AssetGrid';
import SidePanelList from '../SidePanelList';

const ASSET_LIMIT = 24;
const NO_ASSETS: IIngredient[] = [];

/** The brand's newest assets. One opens in Details, in front of this tab. */
export default function AssetsTab() {
  const translate = useTranslations('common.sidePanel');
  const { href } = useOrgUrl();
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
      viewAll={{
        href: href(APP_ROUTES.LIBRARY.ASSETS),
        label: translate('viewAll.library'),
      }}
    >
      <AssetGrid ariaLabel={translate('tabs.assets')} assets={items} />
    </SidePanelList>
  );
}
