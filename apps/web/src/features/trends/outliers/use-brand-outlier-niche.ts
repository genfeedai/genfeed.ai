'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import type { OutlierNiche } from '@genfeedai/contracts/interfaces';
import { classifyOutlierNiche } from '@genfeedai/helpers';
import { TrendsService } from '@genfeedai/services/social/trends.service';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';

/**
 * The niche of the selected brand, told from the keywords, hashtags and
 * categories of its Trends preferences with the same rules that give a tracked
 * creator a niche (#12356). Null while loading, and for a brand whose terms
 * name no niche; the list then starts unfiltered.
 */
export function useBrandOutlierNiche(): OutlierNiche | null {
  const { brandId } = useBrand();
  const query = useAuthedQuery({
    queryFn: async (service) => {
      const preferences = await service.getPreferences();
      return classifyOutlierNiche(
        [
          ...(preferences?.keywords ?? []),
          ...(preferences?.hashtags ?? []),
          ...(preferences?.categories ?? []),
        ],
        { minMatches: 1 },
      );
    },
    queryKey: ['outlier-library', 'brand-niche', brandId ?? null],
    service: (token: string) => TrendsService.getInstance(token),
  });
  return query.data ?? null;
}
