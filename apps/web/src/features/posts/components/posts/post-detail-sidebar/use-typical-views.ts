import type { IPost } from '@genfeedai/contracts/interfaces';
import { normalizeOutlierContentType } from '@genfeedai/helpers';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { OutlierBaselinesService } from '@services/analytics/outlier-baselines.service';

export interface TypicalViews {
  format: string;
  medianViews: number;
  sampleSize: number;
}

const createBaselinesService = (token: string) =>
  OutlierBaselinesService.getInstance(token);

/**
 * What a post like this one usually gets on its account: the median views of
 * the account's recent posts in the same format. `null` until enough of them
 * have been measured, so nothing is ever guessed.
 */
export function useTypicalViews(
  post: IPost | null | undefined,
  isEnabled: boolean,
): TypicalViews | null {
  const accountId = post?.credentialId ?? post?.credential?.id;
  const brandId = post?.brandId ?? post?.brand?.id;
  const format = normalizeOutlierContentType(post?.category ?? '');
  const { data: baseline } = useAuthedQuery({
    enabled: isEnabled && Boolean(accountId && brandId),
    queryFn: async (service, signal) => {
      const [latest] = await service.listSnapshots(
        {
          accountId: accountId ?? '',
          accountType: 'credential',
          brandId: brandId ?? '',
          contentType: format,
          limit: 1,
        },
        signal,
      );
      return latest ?? null;
    },
    queryKey: ['outlier-baselines', 'latest', brandId, accountId, format],
    service: createBaselinesService,
  });

  if (
    !isEnabled ||
    !baseline ||
    baseline.status === 'insufficient_data' ||
    baseline.medianViews === null
  ) {
    return null;
  }
  return {
    format,
    medianViews: baseline.medianViews,
    sampleSize: baseline.sampleSize,
  };
}
