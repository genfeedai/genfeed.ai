'use client';

import { formatPlatformLabel } from '@genfeedai/contracts';
import { formatCompactNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import { getPlatformIcon } from '@genfeedai/helpers/ui/platform-icon/platform-icon.helper';
import Card from '@ui/card/Card';
import Masonry from '@ui/display/masonry/Masonry';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import { useTranslations } from 'next-intl';
import LeaderboardCard from '@/features/analytics/components/leaderboard/LeaderboardCard';
import type {
  SignedOutExamplePost,
  SignedOutExamples,
} from '../props/signed-out-examples.props';
import SignedOutExampleEmpty from './SignedOutExampleEmpty';
import SignedOutExampleFrame from './SignedOutExampleFrame';
import SignedOutPostTile from './SignedOutPostTile';

const TOP_POSTS = 6;

function getReactions({ comments, likes }: SignedOutExamplePost): number {
  return likes + comments;
}

/** Analytics with the numbers Genfeed's public profile reports. */
export default function SignedOutAnalytics({
  analytics,
  posts,
}: SignedOutExamples) {
  const t = useTranslations('common.signedOutStart.examples');
  const topPosts = posts
    .filter(({ media }) => media)
    .toSorted(
      (a, b) =>
        getReactions(b) - getReactions(a) || (b.views ?? 0) - (a.views ?? 0),
    )
    .slice(0, TOP_POSTS);
  // A number no platform reports is left out, never shown as zero.
  const metrics = (
    [
      ['views', analytics?.totals.views],
      ['engagements', analytics?.totals.engagements],
      ['followers', analytics?.totals.followers],
      ['posts', posts.length || null],
    ] as const
  ).flatMap(([key, value]) =>
    value == null ? [] : [{ label: t(key), value: formatCompactNumber(value) }],
  );
  const platforms = analytics?.platforms ?? [];

  if (!analytics && topPosts.length === 0) {
    return (
      <SignedOutExampleFrame section="analytics">
        <SignedOutExampleEmpty />
      </SignedOutExampleFrame>
    );
  }

  return (
    <SignedOutExampleFrame section="analytics">
      <KPISection
        className="mb-6"
        gridCols={{ desktop: 4, mobile: 2 }}
        items={metrics}
        size="md"
      />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
        {topPosts.length > 0 ? (
          <LeaderboardCard className="lg:col-span-2" title={t('topPosts')}>
            <Masonry gap={12} isList maxColumns={3} minColumnWidth={140}>
              {topPosts.map((post, index) => (
                <SignedOutPostTile key={post.id} post={post} rank={index + 1} />
              ))}
            </Masonry>
          </LeaderboardCard>
        ) : null}
        <div className="grid gap-4">
          {platforms.map((platform) => (
            <Card
              headerAction={getPlatformIcon(platform.platform, 'size-5')}
              key={platform.platform}
              label={
                formatPlatformLabel(platform.platform) ?? platform.platform
              }
            >
              <dl className="grid grid-cols-3 gap-2 text-sm">
                {(['views', 'engagements', 'followers'] as const).map((key) => {
                  const value = platform[key];
                  return value === null ? null : (
                    <div key={key}>
                      <dt className="text-xs text-muted-foreground">
                        {t(key)}
                      </dt>
                      <dd className="text-lg font-semibold tabular-nums">
                        {formatCompactNumber(value)}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </Card>
          ))}
        </div>
      </div>
    </SignedOutExampleFrame>
  );
}
