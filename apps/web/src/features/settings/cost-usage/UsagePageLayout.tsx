'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { NotificationsService } from '@services/core/notifications.service';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Button } from '@ui/primitives/button';
import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, type ReactNode, useState } from 'react';
import {
  DEFAULT_USAGE_RANGE_DAYS,
  useUsageFilters,
} from '@/features/settings/cost-usage/usage-filters.context';
import type { UsagePageProps } from '@/features/settings/cost-usage/use-usage-report';

const ALL_BRANDS_VALUE = '__all_brands__';
const RANGE_DAYS = [7, 30, 90, 366];

interface UsageExport {
  filename: string;
  isDisabled: boolean;
  load: () => Promise<ArrayBuffer>;
}

interface UsagePageLayoutProps extends UsagePageProps {
  children: ReactNode;
  /** The rows of this page as a file. A page without rows has none. */
  csv?: UsageExport;
  isRefreshing: boolean;
  onRefresh: () => void;
  title: string;
}

function downloadCsv(csv: ArrayBuffer, filename: string): void {
  const url = window.URL.createObjectURL(
    new Blob([csv], { type: 'text/csv;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

/** What every usage page shares: the period and brand filter, refresh, export. */
export default function UsagePageLayout({
  children,
  csv,
  isRefreshing,
  lockedBrandId,
  onRefresh,
  title,
}: UsagePageLayoutProps): ReactElement {
  const translate = useTranslations('pages.costUsage');
  const { brands } = useBrand();
  const { brandId, rangeDays, setBrandId, setRangeDays } = useUsageFilters();
  const [isExporting, setIsExporting] = useState(false);

  const exportRows = async ({ filename, load }: UsageExport) => {
    setIsExporting(true);
    try {
      downloadCsv(await load(), filename);
      NotificationsService.getInstance().success(
        translate('notifications.exported'),
      );
    } catch {
      NotificationsService.getInstance().error(translate('errors.export'));
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <Container
      label={title}
      refresh={
        <ButtonRefresh isRefreshing={isRefreshing} onClick={onRefresh} />
      }
      right={
        <SubbarControls
          filters={
            <FilterMenu
              facets={[
                {
                  defaultValue: String(DEFAULT_USAGE_RANGE_DAYS),
                  isCounted: false,
                  key: 'dateRange',
                  label: translate('filters.dateRange'),
                  onChange: (value) => setRangeDays(Number(value)),
                  options: RANGE_DAYS.map((days) => ({
                    label: translate('filters.lastDays', { days }),
                    value: String(days),
                  })),
                  selection: 'single',
                  value: String(rangeDays),
                },
                ...(lockedBrandId
                  ? []
                  : [
                      {
                        defaultValue: ALL_BRANDS_VALUE,
                        key: 'brand',
                        label: translate('filters.brand'),
                        onChange: (value: string) =>
                          setBrandId(value === ALL_BRANDS_VALUE ? '' : value),
                        options: [
                          {
                            label: translate('filters.allBrands'),
                            value: ALL_BRANDS_VALUE,
                          },
                          ...brands.map((brand) => ({
                            isLiteral: true,
                            label: brand.label || brand.slug || brand.id,
                            value: brand.id,
                          })),
                        ],
                        selection: 'single' as const,
                        value: brands.some(({ id }) => id === brandId)
                          ? brandId
                          : ALL_BRANDS_VALUE,
                      },
                    ]),
              ]}
              onClear={() => {
                setRangeDays(DEFAULT_USAGE_RANGE_DAYS);
                setBrandId('');
              }}
            />
          }
          primaryAction={
            csv ? (
              <Button
                isDisabled={csv.isDisabled || isExporting}
                onClick={() => void exportRows(csv)}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
              >
                <Download aria-hidden className="size-4" />
                {translate('actions.exportCsv')}
              </Button>
            ) : undefined
          }
        />
      }
      titleVisibility="sr-only"
    >
      <div className="space-y-6 pb-6">{children}</div>
    </Container>
  );
}
