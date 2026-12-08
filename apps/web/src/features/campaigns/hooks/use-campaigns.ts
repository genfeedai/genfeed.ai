'use client';

import type { ContentCampaignStatus } from '@genfeedai/contracts';
import { ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import type { IPaginatedResponse } from '@genfeedai/contracts/interfaces';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useScopedQuery } from '@hooks/data/use-scoped-query/use-scoped-query';
import {
  isCollectionFetchReady,
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import {
  type Campaign,
  type CampaignListQuery,
  CampaignsService,
} from '@services/content/campaigns.service';

export interface UseCampaignsOptions {
  includeArchived?: boolean;
  page?: number;
  search?: string;
  sort?: string;
  status?: ContentCampaignStatus | string;
}

const EMPTY_PAGE: IPaginatedResponse<Campaign> = {
  hasNext: false,
  hasPrevious: false,
  items: [],
  page: 1,
  pageSize: ITEMS_PER_PAGE,
  total: 0,
  totalPages: 1,
};

export function useCampaigns(options: UseCampaignsOptions = {}) {
  const { getToken } = useAuthIdentity();
  const collectionScope = useCollectionScope();
  const { brandId, organizationId, pageScope } = collectionScope;
  const isEnabled = isCollectionFetchReady(collectionScope);
  const page = options.page ?? 1;
  const includeArchived =
    options.includeArchived ??
    (options.status === undefined ? false : undefined);

  const query: CampaignListQuery = {
    ...toBrandListParams({ brandId }),
    ...(includeArchived === undefined ? {} : { includeArchived }),
    limit: ITEMS_PER_PAGE,
    page,
    ...(options.search ? { search: options.search } : {}),
    ...(options.sort ? { sort: options.sort } : {}),
    ...(options.status ? { status: options.status } : {}),
  };

  const {
    data = EMPTY_PAGE,
    isFetching,
    isLoading,
    isError,
    refetch,
  } = useScopedQuery({
    isReady: isEnabled,
    queryFn: async () => {
      const token = await resolveAuthToken(getToken);
      if (!token) {
        return EMPTY_PAGE;
      }
      return CampaignsService.getInstance(token).list(query);
    },
    queryKey: [
      'publish-campaigns',
      organizationId,
      brandId ?? null,
      pageScope,
      options.status ?? null,
      includeArchived ?? null,
      options.search ?? null,
      options.sort ?? null,
      page,
    ],
  });

  return {
    campaigns: data.items,
    isError,
    isLoading,
    isFetching,
    page: data.page,
    refetch,
    total: data.total,
    totalPages: data.totalPages,
  };
}
