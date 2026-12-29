import { PostMediaThumbnail } from '@genfeedai/agent/components/PostMediaThumbnail';
import { formatPlatformLabel } from '@genfeedai/contracts';
import type { AgentWhatWorkedItem } from '@genfeedai/contracts/interfaces';
import {
  multipleBadge,
  viewsBadge,
} from '@genfeedai/helpers/analytics/outlier-badges.helper';
import { formatCompactNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import { Badge } from '@ui/primitives/badge';
import { MetaLine } from '@ui/typography/meta-line';
import { ExternalLink } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactElement, ReactNode } from 'react';

interface AgentPostRowProps {
  /** Buttons of the card the row is in, above its link. */
  children?: ReactNode;
  item: AgentWhatWorkedItem;
  /** Whose post it is, where a card mixes the brand's own with others. */
  sourceLabel?: string;
  testId: string;
}

const LEADING_AT_PATTERN = /^@/;

/**
 * One post in a card: its picture, first lines, who posted it, its numbers and
 * its link. A number the platform did not report is left out. X gives a text
 * post impressions and no views, so impressions show under their own name.
 */
export function AgentPostRow({
  children,
  item,
  sourceLabel,
  testId,
}: AgentPostRowProps): ReactElement {
  const translate = useTranslations('agent.postRow');
  const locale = useLocale();
  const platform = formatPlatformLabel(item.platform) ?? item.platform;
  const posted = item.postedAt
    ? new Date(item.postedAt).toLocaleDateString(locale, {
        day: 'numeric',
        month: 'short',
      })
    : undefined;
  const hasImpressionsOnly = !item.views && Boolean(item.impressions);
  const counts: Array<[string, number | undefined]> = [
    [
      translate('impressions'),
      hasImpressionsOnly ? item.impressions : undefined,
    ],
    [translate('likes'), item.likes],
    [translate('comments'), item.comments],
    [translate('reposts'), item.shares],
    [translate('saves'), item.saves],
  ];
  const stats: Array<[string, ReactNode]> = [
    ...(item.multiple === undefined
      ? []
      : [
          [
            translate('multiple'),
            <Badge key="multiple" {...multipleBadge(item.multiple)} />,
          ] as [string, ReactNode],
        ]),
    ...(item.views === undefined || hasImpressionsOnly
      ? []
      : [
          [
            translate('views'),
            <Badge key="views" {...viewsBadge(item.views)} />,
          ] as [string, ReactNode],
        ]),
    ...counts.flatMap(
      ([label, value]): Array<[string, ReactNode]> =>
        value === undefined ? [] : [[label, formatCompactNumber(value)]],
    ),
    ...(item.averageWatchSeconds === undefined
      ? []
      : [
          [
            translate('averageWatch'),
            translate('seconds', {
              count: Math.round(item.averageWatchSeconds),
            }),
          ] as [string, ReactNode],
        ]),
  ];

  return (
    <li
      className="flex min-w-0 items-center gap-3 px-3 py-2.5"
      data-testid={testId}
    >
      <PostMediaThumbnail label={item.title} media={item.media} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-foreground">
          {item.title}
        </p>
        <MetaLine
          as="p"
          items={[
            sourceLabel,
            item.author?.handle
              ? `@${item.author.handle.replace(LEADING_AT_PATTERN, '')}`
              : item.author?.name,
            platform,
            posted ? translate('posted', { date: posted }) : undefined,
          ]}
        />
        <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
          {stats.map(([label, value]) => (
            <div className="flex items-baseline gap-1.5" key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-medium tabular-nums text-foreground">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        {children}
        {item.url ? (
          <a
            className="inline-flex items-center gap-1 text-2xs text-muted-foreground hover:text-foreground"
            href={item.url}
            rel="noopener noreferrer"
            target="_blank"
          >
            <ExternalLink aria-hidden="true" className="size-3.5" />
            {translate('openPost', { platform })}
          </a>
        ) : null}
      </div>
    </li>
  );
}
