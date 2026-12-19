'use client';
import {
  useAnalyticsToolbar,
  useOptionalAnalyticsContext,
} from '@genfeedai/contexts/analytics/analytics-context';
import type { PatternType } from '@genfeedai/contracts/interfaces';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import CollectionGrid from '@ui/collection/CollectionGrid';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Alert } from '@ui/primitives/alert';
import { EmptyState } from '@ui/primitives/empty-state';
import { Skeleton } from '@ui/primitives/skeleton';
import { FlaskConical } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import PatternCard from '@/features/analytics/performance-lab/PatternCard';
import { usePatternContext } from '@/hooks/data/analytics/use-pattern-context/use-pattern-context';
import type {
  PatternLabFilters,
  PatternLabPageProps,
} from '@/props/analytics/performance-lab.props';

const PLATFORM_OPTIONS = [
  { label: 'TikTok', value: 'tiktok' },
  { label: 'Instagram', value: 'instagram' },
  { label: 'Facebook', value: 'facebook' },
  { label: 'YouTube', value: 'youtube' },
  { label: 'Google Ads', value: 'google_ads' },
] as const;

const PATTERN_TYPE_OPTIONS: Array<{ labelKey: string; value: PatternType }> = [
  { labelKey: 'typeHookFormula', value: 'hook_formula' },
  { labelKey: 'typeCtaFormula', value: 'cta_formula' },
  { labelKey: 'typeContentStructure', value: 'content_structure' },
  { labelKey: 'typeCaptionFormula', value: 'caption_formula' },
  { labelKey: 'typeVisualStyle', value: 'visual_style' },
];

const SCOPE_OPTIONS = [
  { labelKey: 'scopePublic', value: 'public' },
  { labelKey: 'scopePrivate', value: 'private' },
] as const;

const SKELETON_IDS = ['s1', 's2', 's3', 's4', 's5', 's6'];

function PatternCardSkeleton() {
  return (
    <div className="space-y-4 border border-border p-4">
      <div className="flex items-center gap-2">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-5 w-16" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-full" />
      </div>
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-2 w-full" />
      <div className="space-y-1">
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-4/5" />
      </div>
    </div>
  );
}

export default function PatternLabPage({ className }: PatternLabPageProps) {
  const translate = useTranslations('pages.analytics.performanceLab');
  const translateTotal = useTranslations('ui.listTotals');

  const analyticsContext = useOptionalAnalyticsContext();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString();
  const currentPage = Number(searchParams.get('page')) || 1;
  const surfaceFilters = analyticsContext?.filters;
  const setSurfaceFilter = analyticsContext?.setFilter;
  const [localPlatform, setLocalPlatform] = useState<string>('');
  const [localPatternType, setLocalPatternType] = useState<PatternType | ''>(
    '',
  );
  const [localScope, setLocalScope] = useState<string>('');
  const platform = surfaceFilters?.platform ?? localPlatform;
  const patternType =
    (surfaceFilters?.patternType as PatternType | undefined) ??
    localPatternType;
  const scope = surfaceFilters?.visibility ?? localScope;

  const filters: PatternLabFilters = {
    patternType: patternType || undefined,
    platform: platform || undefined,
    scope: scope || undefined,
  };

  const { patterns, isLoading, error, pageTotals } = usePatternContext(
    filters,
    currentPage,
  );

  // A new filter changes what the pages hold, so start again from page 1.
  const resetPage = useCallback(() => {
    const params = new URLSearchParams(searchParamsString);
    if (!params.has('page')) {
      return;
    }
    params.delete('page');
    const queryString = params.toString();
    router.replace(queryString ? `${pathname}?${queryString}` : pathname, {
      scroll: false,
    });
  }, [pathname, router, searchParamsString]);

  const handlePlatformChange = useCallback(
    (value: string) => {
      setLocalPlatform(value);
      setSurfaceFilter?.('platform', value || undefined);
      resetPage();
    },
    [resetPage, setSurfaceFilter],
  );

  const handlePatternTypeChange = useCallback(
    (value: PatternType | '') => {
      setLocalPatternType(value);
      setSurfaceFilter?.('patternType', value || undefined);
      resetPage();
    },
    [resetPage, setSurfaceFilter],
  );

  const handleScopeChange = useCallback(
    (value: string) => {
      setLocalScope(value);
      setSurfaceFilter?.('visibility', value || undefined);
      resetPage();
    },
    [resetPage, setSurfaceFilter],
  );

  const toolbar = useMemo(() => {
    const facets: FilterMenuFacet[] = [
      {
        defaultValue: '',
        key: 'platform',
        label: translate('platform'),
        onChange: handlePlatformChange,
        options: PLATFORM_OPTIONS,
        selection: 'single',
        value: platform,
      },
      {
        defaultValue: '',
        key: 'patternType',
        label: translate('patternType'),
        onChange: (value) => handlePatternTypeChange(value as PatternType | ''),
        options: PATTERN_TYPE_OPTIONS.map(({ labelKey, value }) => ({
          label: translate(labelKey),
          value,
        })),
        selection: 'single',
        value: patternType,
      },
      {
        defaultValue: '',
        key: 'scope',
        label: translate('scope'),
        onChange: handleScopeChange,
        options: SCOPE_OPTIONS.map(({ labelKey, value }) => ({
          label: translate(labelKey),
          value,
        })),
        selection: 'single',
        value: scope,
      },
    ];

    return (
      <FilterMenu
        facets={facets}
        onClear={() => {
          handlePlatformChange('');
          handlePatternTypeChange('');
          handleScopeChange('');
        }}
      />
    );
  }, [
    handlePatternTypeChange,
    handlePlatformChange,
    handleScopeChange,
    patternType,
    platform,
    scope,
    translate,
  ]);

  useAnalyticsToolbar(toolbar);

  return (
    <div className={className}>
      {error && !isLoading && (
        <Alert variant="destructive">
          <div className="space-y-1">
            <div className="font-medium">
              {translate('failedToLoadPatterns')}
            </div>
            <div className="text-xs text-foreground/70">
              {translate('checkYourConnectionAndTry')}
            </div>
          </div>
        </Alert>
      )}

      {isLoading && (
        <CollectionGrid maxColumns={3}>
          {SKELETON_IDS.map((id) => (
            <PatternCardSkeleton key={id} />
          ))}
        </CollectionGrid>
      )}

      {!isLoading && !error && patterns.length === 0 && (
        <EmptyState
          preview="rows"
          icon={FlaskConical}
          title={translate('noPatternsFound')}
        />
      )}

      {!isLoading && !error && patterns.length > 0 && (
        <CollectionGrid maxColumns={3}>
          {patterns.map((pattern) => (
            <PatternCard
              key={pattern.id ?? `${pattern.patternType}-${pattern.label}`}
              pattern={pattern}
            />
          ))}
        </CollectionGrid>
      )}

      {!isLoading && !error && (patterns.length > 0 || currentPage > 1) && (
        <div className="mt-4">
          <AutoPagination
            showTotal
            totalLabel={translateTotal('patterns', {
              count: pageTotals.totalDocs,
            })}
            totals={pageTotals}
          />
        </div>
      )}
    </div>
  );
}
