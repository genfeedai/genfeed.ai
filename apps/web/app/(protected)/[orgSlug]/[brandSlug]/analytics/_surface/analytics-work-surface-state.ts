import {
  APP_ROUTES,
  WHAT_WORKED_FORMATS,
} from '@genfeedai/contracts/constants';
import type {
  AnalyticsQueryDateRange,
  AnalyticsQueryFilterKey,
  AnalyticsQueryFilters,
  AnalyticsQueryMetric,
  AnalyticsQueryReference,
  AnalyticsQuerySelectedResource,
} from '@genfeedai/contracts/interfaces';
import { getAnalyticsMetricDefinitionKey } from '@genfeedai/helpers/analytics/analytics-metric-definition.util';
import { getDefaultDateRange } from '@helpers/utils/date-range.util';
import type {
  AnalyticsSurfaceDescriptor,
  RestoredAnalyticsSurfaceState,
} from '@/features/analytics/props/analytics-work-surface-state.props';

export type {
  AnalyticsSurfaceDescriptor,
  RestoredAnalyticsSurfaceState,
} from '@/features/analytics/props/analytics-work-surface-state.props';

const ANALYTICS_BRAND_PATH_PATTERN =
  /^\/analytics\/brands\/([^/]+)(?:\/platforms\/[^/]+)?$/;
const ANALYTICS_PLATFORM_PATH_PATTERN =
  /^\/analytics\/brands\/([^/]+)\/platforms\/([^/]+)$/;
const ANALYTICS_BRAND_ONLY_PATH_PATTERN = /^\/analytics\/brands\/([^/]+)$/;

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const PLATFORM_PATTERN = /^[a-z0-9_-]{1,32}$/;
const RESOURCE_ID_PATTERN = /^[A-Za-z0-9_-]{1,120}$/;
const MAX_ANALYTICS_RANGE_DAYS = 366;

export const ANALYTICS_DATE_SEARCH_KEYS = Object.freeze({
  endDate: 'endDate',
  startDate: 'startDate',
});

export const ANALYTICS_FILTER_SEARCH_KEYS = Object.freeze({
  credentialId: 'credentialId',
  format: 'format',
  patternType: 'patternType',
  metric: 'metric',
  platform: 'platform',
  postId: 'postId',
  query: 'q',
  show: 'show',
  sort: 'sort',
  source: 'source',
  tier: 'tier',
  timeframe: 'timeframe',
  visibility: 'visibility',
} satisfies Record<AnalyticsQueryFilterKey, string>);

const DEFAULT_DESCRIPTOR = Object.freeze({
  cacheMinutes: 15,
  filterKeys: ['platform', 'credentialId'],
  label: 'Analytics',
  maxVisibleResults: 100,
  metrics: ['views', 'engagement', 'engagementRate', 'posts'],
  source: 'genfeed-analytics-api',
} as const satisfies AnalyticsSurfaceDescriptor);

function normalizeAnalyticsRoute(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  const analyticsIndex = parts.indexOf('analytics');
  if (analyticsIndex === -1) {
    return APP_ROUTES.ANALYTICS.ROOT;
  }
  return `/${parts.slice(analyticsIndex).join('/')}`;
}

function resolveDescriptor(route: string): AnalyticsSurfaceDescriptor {
  if (route === APP_ROUTES.ANALYTICS.ROOT) {
    return { ...DEFAULT_DESCRIPTOR, exportKind: 'published-posts' };
  }
  if (route === APP_ROUTES.ANALYTICS.POSTS) {
    return {
      cacheMinutes: 15,
      defaultFilters: { metric: 'views' },
      exportKind: 'published-posts',
      filterKeys: [
        'metric',
        'platform',
        'credentialId',
        'format',
        'postId',
        'query',
        'show',
        'source',
      ],
      label: 'Post analytics',
      maxVisibleResults: 50,
      metrics: ['views', 'engagement', 'likes'],
      source: 'genfeed-analytics-api',
    };
  }
  if (route === APP_ROUTES.ANALYTICS.BRANDS) {
    return {
      cacheMinutes: 15,
      defaultFilters: { sort: 'engagement' },
      filterKeys: ['query', 'sort'],
      label: 'Brand analytics',
      maxVisibleResults: 100,
      metrics: ['engagement', 'views', 'posts', 'engagementRate'],
      source: 'genfeed-analytics-api',
    };
  }
  if (route.startsWith(`${APP_ROUTES.ANALYTICS.BRANDS}/`)) {
    return {
      cacheMinutes: 15,
      filterKeys: [],
      label: 'Brand analytics',
      maxVisibleResults: 100,
      metrics: ['engagement', 'views', 'posts', 'engagementRate'],
      source: 'genfeed-analytics-api',
    };
  }
  if (route === APP_ROUTES.ANALYTICS.HOOKS) {
    return {
      cacheMinutes: 15,
      filterKeys: ['postId', 'tier'],
      label: 'Hook performance',
      maxVisibleResults: 100,
      metrics: ['views', 'likes', 'comments', 'shares', 'engagementRate'],
      source: 'genfeed-analytics-api',
    };
  }
  if (route === APP_ROUTES.ANALYTICS.LINKS) {
    return {
      cacheMinutes: 15,
      filterKeys: ['platform'],
      label: 'Short links',
      maxVisibleResults: 20,
      metrics: [],
      source: 'genfeed-analytics-api',
    };
  }
  if (route === APP_ROUTES.ANALYTICS.OUTLIERS) {
    return {
      cacheMinutes: 15,
      defaultFilters: { timeframe: '72h' },
      filterKeys: ['platform', 'tier', 'timeframe'],
      label: 'Outliers',
      maxVisibleResults: 50,
      metrics: ['views'],
      source: 'genfeed-analytics-api',
    };
  }
  if (route === APP_ROUTES.ANALYTICS.PERFORMANCE_LAB) {
    return {
      cacheMinutes: 15,
      filterKeys: ['patternType', 'platform', 'visibility'],
      label: 'Performance lab',
      maxVisibleResults: 100,
      metrics: ['engagement', 'engagementRate', 'views'],
      source: 'genfeed-analytics-api',
    };
  }
  if (route === APP_ROUTES.ANALYTICS.INSIGHTS) {
    return {
      cacheMinutes: 15,
      filterKeys: [],
      label: 'Analytics insights',
      maxVisibleResults: 100,
      metrics: ['engagementRate', 'views'],
      source: 'genfeed-analytics-api',
    };
  }
  return DEFAULT_DESCRIPTOR;
}

function parseDateKey(value: string | null): Date | null {
  if (!value || !DATE_KEY_PATTERN.test(value)) {
    return null;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
    ? null
    : date;
}

function isValidDateRange(
  startDate: Date,
  endDate: Date,
  latestAllowedDate: Date,
): boolean {
  const durationDays =
    Math.floor((endDate.getTime() - startDate.getTime()) / 86_400_000) + 1;
  return (
    durationDays >= 1 &&
    durationDays <= MAX_ANALYTICS_RANGE_DAYS &&
    endDate.getTime() <= latestAllowedDate.getTime()
  );
}

function normalizeFilterValue(
  key: AnalyticsQueryFilterKey,
  value: string | null,
): string | undefined {
  const normalized = value?.trim();
  if (!normalized) {
    return undefined;
  }
  // An invalid account must reach API validation; dropping it would broaden the report.
  if (key === 'credentialId') return normalized;
  if (key === 'platform') {
    return PLATFORM_PATTERN.test(normalized) ? normalized : undefined;
  }
  if (key === 'postId') {
    return RESOURCE_ID_PATTERN.test(normalized) ? normalized : undefined;
  }
  if (key === 'patternType') {
    return [
      'caption_formula',
      'content_structure',
      'cta_formula',
      'hook_formula',
      'visual_style',
    ].includes(normalized)
      ? normalized
      : undefined;
  }
  if (key === 'metric' || key === 'sort') {
    return getAnalyticsMetricDefinitionKey(normalized) ? normalized : undefined;
  }
  if (key === 'tier') {
    return ['breakout', 'outlier'].includes(normalized)
      ? normalized
      : undefined;
  }
  if (key === 'timeframe') {
    return ['24h', '72h', '7d', '30d', '90d'].includes(normalized)
      ? normalized
      : undefined;
  }
  if (key === 'format') {
    return WHAT_WORKED_FORMATS.find((format) => format === normalized);
  }
  if (key === 'show') {
    return normalized === 'winners' ? normalized : undefined;
  }
  if (key === 'source') {
    return normalized === 'extension' ? normalized : undefined;
  }
  if (key === 'visibility') {
    return ['private', 'public'].includes(normalized) ? normalized : undefined;
  }
  const containsControlCharacter = Array.from(normalized).some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint < 32 || codePoint === 127;
  });
  return normalized.length <= 120 && !containsControlCharacter
    ? normalized
    : undefined;
}

/**
 * The brand id named by the route itself. `/analytics/brands/:id` and its
 * `/platforms/:platform` child both scope to exactly one brand, but
 * `resolveSelectedResource` narrows the child route's selected resource to
 * the platform — losing the enclosing brand id. Callers that need "which
 * brand does this route name" (chrome scope label, thread brand rebinding)
 * read this instead of `selectedResource`.
 */
function resolveRouteBrandId(route: string): string | undefined {
  const brandMatch = route.match(ANALYTICS_BRAND_PATH_PATTERN);
  return brandMatch ? brandMatch[1] : undefined;
}

function resolveSelectedResource(
  route: string,
  filters: AnalyticsQueryFilters,
): AnalyticsQuerySelectedResource | undefined {
  if (filters.postId) {
    return { id: filters.postId, kind: 'post' };
  }
  const brandPlatformMatch = route.match(ANALYTICS_PLATFORM_PATH_PATTERN);
  if (brandPlatformMatch) {
    return { id: brandPlatformMatch[2], kind: 'platform' };
  }
  const brandMatch = route.match(ANALYTICS_BRAND_ONLY_PATH_PATTERN);
  if (brandMatch) {
    return { id: brandMatch[1], kind: 'brand' };
  }
  return undefined;
}

export function restoreAnalyticsSurfaceState({
  pathname,
  searchParams,
}: {
  readonly pathname: string;
  readonly searchParams: URLSearchParams;
}): RestoredAnalyticsSurfaceState {
  const canonicalSearchParams = new URLSearchParams(searchParams);
  const normalizedRoute = normalizeAnalyticsRoute(pathname);
  const descriptor = resolveDescriptor(normalizedRoute);
  const defaults = getDefaultDateRange();
  const latestAllowedDate = parseDateKey(defaults.endDate) as Date;
  const requestedStartKey = searchParams.get(
    ANALYTICS_DATE_SEARCH_KEYS.startDate,
  );
  const requestedEndKey = searchParams.get(ANALYTICS_DATE_SEARCH_KEYS.endDate);
  const requestedStartDate = parseDateKey(requestedStartKey);
  const requestedEndDate = parseDateKey(requestedEndKey);
  const hasValidRange = Boolean(
    requestedStartDate &&
      requestedEndDate &&
      isValidDateRange(requestedStartDate, requestedEndDate, latestAllowedDate),
  );
  const startDateKey = hasValidRange
    ? (requestedStartKey as string)
    : defaults.startDate;
  const endDateKey = hasValidRange
    ? (requestedEndKey as string)
    : defaults.endDate;

  canonicalSearchParams.set(ANALYTICS_DATE_SEARCH_KEYS.startDate, startDateKey);
  canonicalSearchParams.set(ANALYTICS_DATE_SEARCH_KEYS.endDate, endDateKey);

  const filters: Partial<Record<AnalyticsQueryFilterKey, string>> = {
    ...descriptor.defaultFilters,
  };
  for (const [filterKey, searchKey] of Object.entries(
    ANALYTICS_FILTER_SEARCH_KEYS,
  ) as Array<[AnalyticsQueryFilterKey, string]>) {
    const requestedValue = searchParams.get(searchKey);
    if (!descriptor.filterKeys.includes(filterKey)) {
      if (requestedValue !== null) {
        canonicalSearchParams.delete(searchKey);
      }
      continue;
    }
    const normalizedValue = normalizeFilterValue(filterKey, requestedValue);
    if (normalizedValue) {
      filters[filterKey] = normalizedValue;
      canonicalSearchParams.set(searchKey, normalizedValue);
    } else if (requestedValue !== null) {
      canonicalSearchParams.delete(searchKey);
    }
  }

  for (const [filterKey, defaultValue] of Object.entries(
    descriptor.defaultFilters ?? {},
  ) as Array<[AnalyticsQueryFilterKey, string]>) {
    canonicalSearchParams.set(
      ANALYTICS_FILTER_SEARCH_KEYS[filterKey],
      filters[filterKey] ?? defaultValue,
    );
  }

  const dateRange = {
    endDate: parseDateKey(endDateKey),
    startDate: parseDateKey(startDateKey),
  };
  const selectedResource = resolveSelectedResource(normalizedRoute, filters);
  const routeBrandId = resolveRouteBrandId(normalizedRoute);

  return {
    canonicalSearchParams,
    dateRange,
    dateRangeKeys: { endDate: endDateKey, startDate: startDateKey },
    descriptor,
    filters,
    isCanonical: canonicalSearchParams.toString() === searchParams.toString(),
    normalizedRoute,
    ...(routeBrandId ? { routeBrandId } : {}),
    ...(selectedResource ? { selectedResource } : {}),
  };
}

function hashQueryReference(value: string): string {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function buildAnalyticsQueryReference({
  brandId,
  dateRange,
  descriptor,
  filters,
  normalizedRoute,
  organizationId,
  selectedResource,
}: {
  readonly brandId?: string;
  readonly dateRange: AnalyticsQueryDateRange;
  readonly descriptor: AnalyticsSurfaceDescriptor;
  readonly filters: AnalyticsQueryFilters;
  readonly normalizedRoute: string;
  readonly organizationId: string;
  readonly selectedResource?: AnalyticsQuerySelectedResource;
}): AnalyticsQueryReference {
  const metricCandidate = filters.metric ?? filters.sort;
  const metric = metricCandidate
    ? (metricCandidate as AnalyticsQueryMetric)
    : descriptor.metrics[0];
  const identity = JSON.stringify({
    brandId,
    dateRange,
    filters,
    normalizedRoute,
    organizationId,
    selectedResource,
  });

  return {
    ...(brandId ? { brandId } : {}),
    dateRange,
    filters,
    id: `analytics-query-${hashQueryReference(identity)}`,
    kind: 'analytics-query',
    ...(metric ? { metric } : {}),
    organizationId,
    provenance: {
      authority: 'server-hydrated',
      source: descriptor.source,
      summaryAuthority: 'derivative',
    },
    route: normalizedRoute,
    ...(selectedResource ? { selectedResource } : {}),
    version: 1,
  };
}
