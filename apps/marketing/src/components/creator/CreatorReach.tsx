import { formatCompactNumberIntl } from '@genfeedai/helpers/formatting/format/format.helper';
import type { CreatorReachProps } from '@props/content/creator.props';
import { MetaLine } from '@ui/typography/meta-line';

/**
 * What the creator's posts have reached across every connected platform, one
 * line in the header: followers, views and engagements. Views is the larger of
 * a post's views and impressions, summed, so a network that reports only one
 * of the two still counts and none is counted twice. A metric with no data is
 * left out, and a creator with none shows nothing, never a row of zeros.
 */
export default function CreatorReach({
  reach,
}: CreatorReachProps): React.ReactElement | null {
  const items = [
    { label: 'followers', value: reach?.followers },
    { label: 'views', value: reach?.views },
    { label: 'engagements', value: reach?.engagements },
  ].flatMap(({ label, value }) =>
    value && value > 0
      ? [{ label, value: formatCompactNumberIntl(value) }]
      : [],
  );

  if (items.length === 0) {
    return <span />;
  }

  return (
    <MetaLine
      as="p"
      className="tabular-nums"
      data-testid="creator-reach"
      size="sm"
      items={items.map((item) => (
        <span key={item.label}>
          <span className="font-medium text-foreground">{item.value}</span>{' '}
          {item.label}
        </span>
      ))}
    />
  );
}
