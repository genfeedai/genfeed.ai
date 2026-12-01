import type { TableColumn } from '@props/ui/display/table.props';
import { AnalyticsMetricLabel } from '@ui/analytics/metric-definition/AnalyticsMetricInfo';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import Link from 'next/link';

/** Rank, entity and posts: the columns every ranked listing shares. */
export function rankColumn<T>(rankOf: (item: T) => number): TableColumn<T> {
  return {
    className: 'w-10',
    header: '#',
    key: 'rank',
    render: (item) => (
      <span className="font-mono font-semibold">{rankOf(item)}</span>
    ),
  };
}

export function entityColumn<T>(
  header: string,
  read: (item: T) => { href: string; name: string; src?: string },
): TableColumn<T> {
  return {
    header,
    key: 'entity',
    render: (item) => {
      const { href, name, src } = read(item);

      return (
        <Link
          className="flex min-w-0 items-center gap-2 hover:text-primary"
          href={href}
        >
          <BrandAvatar alt={name || header} name={name} size="sm" src={src} />
          <span className="min-w-0 truncate font-medium">
            {name || 'Unknown'}
          </span>
        </Link>
      );
    },
  };
}

export function postsColumn<T>(
  label: string,
  read: (item: T) => number,
): TableColumn<T> {
  return {
    className: 'text-right',
    header: <AnalyticsMetricLabel metric="posts">{label}</AnalyticsMetricLabel>,
    key: 'totalPosts',
    render: (item) => (
      <span className="font-mono">{read(item).toLocaleString('en-US')}</span>
    ),
  };
}
