import type { IReleaseGroup } from '@genfeedai/contracts/interfaces';
import { getPublishingReleaseHref } from '@helpers/content/posts.helper';
import { toConnectedAccount } from '@helpers/publisher/connected-account.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { ListRow } from '@ui/lists/list-row/ListRow';
import DateText from '@ui/time/DateText';
import { useTranslations } from 'next-intl';
import { WorkspaceSurface } from '@/components/overview/WorkspaceSurface';
import {
  releaseContentPreview,
  releaseDisplayTitle,
} from '@/features/posts/rail/release-rail-row.helpers';
import { isTargetLive } from '@/features/posts/shared/release-status.helpers';
import type { AsyncState } from '@/props/shared';
import { resolveAccountLabel } from '../account-label.util';
import PublishingOverviewAsyncSection from './PublishingOverviewAsyncSection';

export default function RecentlyPublishedSection({
  state,
  onRetry,
}: {
  state: AsyncState<IReleaseGroup[]>;
  onRetry: () => void;
}) {
  const translate = useTranslations('pages.publishing.overview');
  const { href } = useOrgUrl();
  return (
    <WorkspaceSurface
      data-testid="publishing-overview-recent"
      density="compact"
      flush
      title={translate('recentTitle')}
    >
      <PublishingOverviewAsyncSection
        state={state}
        onRetry={onRetry}
        loadingLabel={translate('recentTitle')}
        errorMessage={translate('recentError')}
      >
        {(releases) => {
          const rows = releases
            .flatMap((release) =>
              (release.targets ?? []).flatMap((target) => {
                const publishedAt = target.publishedAt ?? release.publishedAt;
                if (
                  !isTargetLive(target) ||
                  !publishedAt ||
                  !Number.isFinite(Date.parse(publishedAt))
                )
                  return [];
                return [{ release, target, publishedAt }];
              }),
            )
            .sort(
              (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt),
            )
            .slice(0, 6);
          if (!rows.length)
            return (
              <p className="px-4 py-3 text-sm text-muted-foreground sm:px-5">
                {translate('recentEmpty')}
              </p>
            );
          return rows.map(({ release, target, publishedAt }) => (
            <ListRow
              key={target.id}
              density="compact"
              href={href(getPublishingReleaseHref(release.id))}
              leading={
                <ConnectedAccountAvatar
                  account={
                    target.credential
                      ? toConnectedAccount(target.credential)
                      : { platform: target.platform }
                  }
                  size="md"
                />
              }
              title={
                releaseDisplayTitle(release) ||
                releaseContentPreview(release) ||
                translate('untitledPost')
              }
              meta={resolveAccountLabel(target.credential, target.platform)}
              trailing={
                <DateText
                  className="text-xs text-muted-foreground"
                  value={publishedAt}
                />
              }
            />
          ));
        }}
      </PublishingOverviewAsyncSection>
    </WorkspaceSurface>
  );
}
