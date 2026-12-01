'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import type {
  AdsChannel,
  AdsDiscoveryAdvertiser,
  AdsDiscoveryResponse,
  AdsDiscoverySample,
  AdsResearchPlatform,
} from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { AdsResearchService } from '@services/ads/ads-research.service';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useResearchSearchParamState } from '@/features/research/work-surface/ResearchWorkSurfaceProvider';
import {
  type AdsDiscoveryFormat,
  type AdsDiscoveryProvider,
  DISCOVERY_FORMATS,
  DISCOVERY_MIN_KEYWORD_LENGTH,
  getDiscoveryCountries,
  getDiscoveryProvider,
} from './ads-discovery.constants';

const ALL_COUNTRIES = 'all';
// `all`, or a two-letter country code the archives use.
const COUNTRY_PARAM_PATTERN = /^(?:all|[A-Z]{2})$/;
const DISCOVERY_LIMIT = 24;
const DISCOVERY_STALE_MS = 5 * 60 * 1000;

/** One saved competitor creative with the advertiser it belongs to. */
export interface AdsDiscoveryTileModel {
  advertiser: AdsDiscoveryAdvertiser;
  key: string;
  sample: AdsDiscoverySample;
}

export type AdsDiscoveryStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'empty'
  | 'pending'
  | 'unsupported'
  | 'unavailable'
  | 'failed';

interface UseAdsDiscoveryParams {
  channel: AdsChannel;
  /** The page's one search text. */
  keyword: string;
  platform: AdsResearchPlatform | 'all';
  /** False when the page shows only the owner's accounts or saved ads. */
  isSourceIncluded: boolean;
}

function toStatus(
  response: AdsDiscoveryResponse | undefined,
  isLoading: boolean,
  isError: boolean,
): AdsDiscoveryStatus {
  if (isError) return 'failed';
  if (isLoading) return 'loading';
  return response?.status ?? 'idle';
}

/**
 * The saved competitor creatives behind the page's one search field. The
 * archive comes from the Platform facet (and the Google channel), the format
 * and country from the Filters menu, so the wall reads like every other
 * search page instead of carrying a second search form.
 */
export function useAdsDiscovery({
  channel,
  isSourceIncluded,
  keyword,
  platform,
}: UseAdsDiscoveryParams) {
  const { brandId, isReady, organizationId } = useBrand();
  const getService = useAuthedService((token: string) =>
    AdsResearchService.getInstance(token),
  );
  const [format, setFormat] = useResearchSearchParamState<AdsDiscoveryFormat>({
    allowedValues: DISCOVERY_FORMATS,
    defaultValue: 'visual',
    key: 'format',
  });
  const [storedCountry, setCountry] = useResearchSearchParamState<string>({
    defaultValue: ALL_COUNTRIES,
    key: 'country',
    pattern: COUNTRY_PARAM_PATTERN,
  });

  const provider: AdsDiscoveryProvider | null = getDiscoveryProvider(
    platform,
    channel,
  );
  const countries = useMemo(() => getDiscoveryCountries(provider), [provider]);
  // A country the chosen archive does not cover reads as "all", the way the
  // old form reset it on every provider change.
  const country = countries.includes(storedCountry)
    ? storedCountry
    : ALL_COUNTRIES;
  const query = keyword.trim();
  const isEnabled =
    isReady &&
    isSourceIncluded &&
    provider !== null &&
    query.length >= DISCOVERY_MIN_KEYWORD_LENGTH;

  const { data, isError, isFetching, refetch } = useQuery({
    enabled: isEnabled,
    queryFn: async ({ signal }) => {
      const service = await getService();
      return service.discover(
        {
          brandId: brandId || undefined,
          countries: country === ALL_COUNTRIES ? undefined : country,
          keyword: query,
          limit: DISCOVERY_LIMIT,
          mediaType: format,
          platform: provider as AdsDiscoveryProvider,
        },
        signal,
      );
    },
    queryKey: [
      'ads-discovery',
      organizationId,
      brandId,
      provider,
      query,
      format,
      country,
    ],
    // A failed or pending search is shown, never replayed behind the page.
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: DISCOVERY_STALE_MS,
  });

  const response = isEnabled ? data : undefined;
  const tiles = useMemo<AdsDiscoveryTileModel[]>(
    () =>
      response?.status === 'ready'
        ? response.advertisers.flatMap((advertiser) =>
            advertiser.samples.map((sample) => ({
              advertiser,
              key: `discovery-${advertiser.id}-${sample.id}`,
              sample,
            })),
          )
        : [],
    [response],
  );

  return {
    brandId,
    countries,
    country,
    format,
    isActive: isEnabled,
    provider,
    refetch,
    sampleCount: response?.sampleCount ?? 0,
    setCountry,
    setFormat,
    status: isEnabled
      ? toStatus(response, isFetching && !response, isError)
      : ('idle' as AdsDiscoveryStatus),
    tiles,
  };
}
