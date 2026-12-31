'use client';

import type { IPost } from '@genfeedai/contracts/interfaces';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { TrackedLinksService } from '@services/analytics/tracked-links.service';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import InspectorSection from '@/components/posts/post-detail-sidebar/InspectorSection';
import { useIsLinkTracked } from './use-is-link-tracked';

const createLinksService = (token: string) =>
  TrackedLinksService.getInstance(token);

/**
 * What a published post's short links brought. A post published with its links
 * as written has nothing to count, so it shows nothing.
 */
export default function PostSidebarLinkStats({ post }: { post: IPost }) {
  const translate = useTranslations('ui.postDetailInspector');
  const isTracked = useIsLinkTracked(post);
  const statsQuery = useAuthedQuery({
    queryFn: (service, signal) =>
      service.getResults({ postId: post.id }, signal),
    queryKey: ['tracked-links', 'results', 'post', post.id],
    service: createLinksService,
  });
  const totals = statsQuery.data?.totals;

  // Clicks counted before tracking was turned off still show.
  const hasStats = totals
    ? isTracked || totals.clicks > 0
    : isTracked && statsQuery.isError;
  if (!hasStats) {
    return null;
  }

  return (
    <InspectorSection
      isDefaultOpen
      testId="inspector-links"
      title={translate('links')}
    >
      {totals ? (
        <dl className="divide-y divide-border pb-3 text-sm">
          <div className="flex items-center justify-between gap-4 py-2">
            <dt className="text-muted-foreground">{translate('linkClicks')}</dt>
            <dd>{formatCompactNumber(totals.clicks)}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-2">
            <dt className="text-muted-foreground">
              {translate('linkUniqueClicks')}
            </dt>
            <dd>{formatCompactNumber(totals.uniqueClicks)}</dd>
          </div>
        </dl>
      ) : (
        <InlineMessage className="pb-3" tone="error">
          {translate('linkStatsError')}
        </InlineMessage>
      )}
    </InspectorSection>
  );
}
