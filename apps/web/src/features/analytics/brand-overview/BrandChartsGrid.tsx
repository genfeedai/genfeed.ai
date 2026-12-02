'use client';

import { ButtonSize, ButtonVariant, parsePlatform } from '@genfeedai/contracts';
import { getPlatformIcon } from '@helpers/ui/platform-icon/platform-icon.helper';
import { Button } from '@ui/primitives/button';
import { Skeleton } from '@ui/primitives/skeleton';
import { ArrowRight } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import type { PlatformComparisonData } from '@/features/analytics/props/analytics.props';
import type { PlatformTimeSeriesDataPoint } from '@/props/analytics/charts.props';

const PlatformComparisonChart = dynamic(
  () =>
    import(
      '@/features/analytics/components/analytics/charts/platform-comparison/platform-comparison-chart'
    ).then((mod) => mod.PlatformComparisonChart),
  {
    loading: () => <Skeleton className="h-chart w-full" />,
    ssr: false,
  },
);

const PlatformTimeSeriesChart = dynamic(
  () =>
    import(
      '@/features/analytics/components/analytics/charts/platform-time-series/platform-time-series-chart'
    ).then((mod) => mod.PlatformTimeSeriesChart),
  {
    loading: () => <Skeleton className="h-chart w-full" />,
    ssr: false,
  },
);

type BrandChartsGridProps = {
  basePath: string;
  brandId: string;
  connectedPlatforms: string[];
  isLoading: boolean;
  isLoadingTimeSeries: boolean;
  platformComparisonData: PlatformComparisonData[];
  timeSeriesData: PlatformTimeSeriesDataPoint[];
};

export default function BrandChartsGrid({
  basePath,
  brandId,
  connectedPlatforms,
  isLoading,
  isLoadingTimeSeries,
  platformComparisonData,
  timeSeriesData,
}: BrandChartsGridProps) {
  const translate = useTranslations('pages.analytics.brandOverview');

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <WorkspaceSurface
        density="compact"
        title={translate('platformComparison')}
      >
        <PlatformComparisonChart
          data={platformComparisonData}
          isLoading={isLoading}
          height={300}
        />
        {platformComparisonData.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-4">
            {platformComparisonData.map(({ platform }) => (
              <Button
                asChild
                key={platform}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              >
                <Link
                  href={`${basePath}/brands/${brandId}/platforms/${platform}`}
                >
                  {getPlatformIcon(platform, 'size-4')}
                  <span className="capitalize">{platform}</span>
                  <ArrowRight className="size-3.5" />
                </Link>
              </Button>
            ))}
          </div>
        )}
      </WorkspaceSurface>

      <WorkspaceSurface
        density="compact"
        title={translate('performanceTrends')}
      >
        <PlatformTimeSeriesChart
          data={timeSeriesData}
          platforms={connectedPlatforms.flatMap((platform) => {
            const parsed = parsePlatform(platform);
            return parsed ? [parsed] : [];
          })}
          isLoading={isLoadingTimeSeries}
          height={300}
        />
      </WorkspaceSurface>
    </div>
  );
}
