import type { IBrandWithStats } from '@genfeedai/contracts/interfaces';
import {
  formatCompactNumberIntl,
  formatPercentageSimple,
} from '@helpers/formatting/format/format.helper';
import { toConnectedAccount } from '@helpers/publisher/connected-account.helper';
import type { Brand } from '@models/organization/brand.model';
import ConnectedAccountStack from '@ui/display/connected-account/ConnectedAccountStack';
import { BrandAvatar } from '@ui/primitives/brand-avatar';

type BrandColumnLabel =
  | 'brand'
  | 'engagement'
  | 'engagementRate'
  | 'none'
  | 'platforms'
  | 'posts'
  | 'views';

interface BuildBrandColumnsOptions {
  /** Last-period analytics by brand id; a brand it lacks shows "-". */
  statsByBrandId: ReadonlyMap<string, IBrandWithStats>;
  translateText: (key: BrandColumnLabel) => string;
}

function statCell(
  stats: IBrandWithStats | undefined,
  format: (stats: IBrandWithStats) => string,
) {
  return (
    <span className="text-sm tabular-nums text-foreground/80">
      {stats ? format(stats) : '-'}
    </span>
  );
}

/**
 * Columns of the organization's Brands table. The slug sits under the brand
 * name; the numbers are the brand's totals over the analytics period the page
 * reads, so the headers name that period.
 */
export function buildBrandColumns({
  statsByBrandId,
  translateText,
}: BuildBrandColumnsOptions) {
  return [
    {
      header: translateText('brand'),
      key: 'label',
      sortable: true,
      // The table links this name to the brand settings page (`getRowLink`).
      render: (brand: Brand) => (
        <div className="flex items-center gap-2.5">
          <BrandAvatar
            alt={brand.label}
            name={brand.label}
            size="sm"
            src={brand.logoUrl}
          />
          <div className="min-w-0">
            <div className="truncate font-medium">{brand.label}</div>
            {brand.slug ? (
              <div className="truncate text-xs text-foreground/60">
                @{brand.slug}
              </div>
            ) : null}
          </div>
        </div>
      ),
    },
    {
      header: translateText('platforms'),
      key: 'credentials',
      render: (brand: Brand) => (
        <ConnectedAccountStack
          emptyLabel={translateText('none')}
          items={(brand.credentials ?? []).map((credential) => ({
            ...toConnectedAccount(credential),
            id: credential.id,
          }))}
        />
      ),
    },
    {
      header: translateText('posts'),
      key: 'totalPosts',
      render: (brand: Brand) =>
        statCell(statsByBrandId.get(brand.id), (stats) =>
          formatCompactNumberIntl(stats.totalPosts),
        ),
    },
    {
      header: translateText('views'),
      key: 'totalViews',
      render: (brand: Brand) =>
        statCell(statsByBrandId.get(brand.id), (stats) =>
          formatCompactNumberIntl(stats.totalViews),
        ),
    },
    {
      header: translateText('engagement'),
      key: 'totalEngagement',
      render: (brand: Brand) =>
        statCell(statsByBrandId.get(brand.id), (stats) =>
          formatCompactNumberIntl(stats.totalEngagement),
        ),
    },
    {
      header: translateText('engagementRate'),
      key: 'avgEngagementRate',
      render: (brand: Brand) =>
        statCell(statsByBrandId.get(brand.id), (stats) =>
          formatPercentageSimple(stats.avgEngagementRate, 2),
        ),
    },
  ];
}
