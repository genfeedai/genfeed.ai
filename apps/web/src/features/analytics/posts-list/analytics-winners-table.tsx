'use client';

import type {
  IWinnerPost,
  WinnerSignalEvidence,
} from '@genfeedai/contracts/interfaces';
import { tierVariant } from '@genfeedai/helpers/analytics/outlier-badges.helper';
import { formatNumberWithCommas } from '@helpers/formatting/format/format.helper';
import type { TableAction, TableColumn } from '@props/ui/display/table.props';
import CardIcon from '@ui/card/icon/CardIcon';
import Table from '@ui/display/table/Table';
import Pagination from '@ui/navigation/pagination/Pagination';
import { Badge } from '@ui/primitives/badge';
import { MetaLine } from '@ui/typography/meta-line';
import { FileText, Repeat2, Video } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import type { AnalyticsWinnersTableProps } from '@/features/analytics/props/analytics-winners-table.props';
import { useOptionalDiscoveryRemix } from '@/features/research/remix/DiscoveryRemixProvider';
import { useClientPagination } from '@/hooks/data/pagination/use-client-pagination/use-client-pagination';

const WINNERS_PAGE_SIZE = 12;

function formatSignalValue(evidence: WinnerSignalEvidence, value: number) {
  return evidence.signal === 'engagementRate'
    ? `${value.toFixed(2)}%`
    : formatNumberWithCommas(Math.round(value));
}

function matchesSearch(winner: IWinnerPost, search: string): boolean {
  const normalized = search.trim().toLowerCase();
  if (!normalized) return true;
  return (
    winner.postId === normalized ||
    [winner.label, winner.description, winner.brandName, winner.platform].some(
      (field) => (field ?? '').toLowerCase().includes(normalized),
    )
  );
}

/** The picture of a winning post, or an icon for a video or a text post. */
function WinnerThumbnail({ media }: Pick<IWinnerPost, 'media'>) {
  if (media?.thumbnailUrl) {
    return (
      <Image
        alt=""
        className="size-16 shrink-0 rounded-md object-cover"
        height={64}
        src={media.thumbnailUrl}
        unoptimized
        width={64}
      />
    );
  }

  return <CardIcon icon={media ? Video : FileText} size="2xl" tone="muted" />;
}

/**
 * #5502 the Winners view of Analytics Posts: each row names the signals that
 * beat the account baseline, with the value, baseline and sample behind it.
 */
export default function AnalyticsWinnersTable({
  winners,
  search,
  isLoading,
  hasError,
  onRetry,
  onSelectPost,
}: AnalyticsWinnersTableProps) {
  const translate = useTranslations('pages.analytics.winners');
  const translateTotal = useTranslations('ui.listTotals');
  const remix = useOptionalDiscoveryRemix();

  const items = useMemo(
    () => winners.filter((winner) => matchesSearch(winner, search)),
    [search, winners],
  );

  const pagination = useClientPagination(items, {
    pageSize: WINNERS_PAGE_SIZE,
    resetKey: search,
  });

  const columns: TableColumn<IWinnerPost>[] = useMemo(
    () => [
      {
        header: translate('columns.post'),
        key: 'label',
        render: (winner) => (
          <div className="flex items-center gap-3">
            <WinnerThumbnail media={winner.media} />
            <div className="flex min-w-0 flex-col">
              <span className="font-medium line-clamp-1">
                {winner.label || winner.description || translate('untitled')}
              </span>
              <MetaLine
                items={[
                  ...(winner.brandName
                    ? [winner.brandName, winner.platform]
                    : [winner.platform]),
                ]}
              />
            </div>
          </div>
        ),
      },
      {
        header: translate('columns.evidence'),
        key: 'evidence',
        render: (winner) => (
          <ul className="flex flex-col gap-1">
            {winner.evidence.map((evidence) => (
              <li
                key={evidence.signal}
                className="flex flex-wrap items-center gap-2 text-xs"
              >
                <Badge variant={tierVariant(evidence.tier)}>
                  {translate(`tiers.${evidence.tier}`)}
                </Badge>
                <span>
                  {translate('evidence', {
                    baseline: formatSignalValue(evidence, evidence.baseline),
                    ratio: evidence.ratio.toFixed(1),
                    sampleSize: evidence.sampleSize,
                    signal: translate(`signals.${evidence.signal}`),
                    value: formatSignalValue(evidence, evidence.value),
                  })}
                </span>
              </li>
            ))}
          </ul>
        ),
      },
    ],
    [translate],
  );

  const actions = useMemo<TableAction<IWinnerPost>[]>(
    () => [
      {
        icon: <Repeat2 aria-hidden="true" />,
        isVisible: () => Boolean(remix),
        onClick: (winner) =>
          void remix?.openRemix({ kind: 'owned_post', postId: winner.postId }),
        tooltip: translate('remix'),
      },
    ],
    [remix, translate],
  );

  return (
    <div className="flex flex-col gap-4">
      <Table<IWinnerPost>
        isPaginated
        label={translate('tableLabel')}
        items={pagination.pageItems}
        isLoading={isLoading}
        actions={actions}
        error={
          hasError ? { title: translate('loadError'), onRetry } : undefined
        }
        columns={columns}
        emptyLabel={translate('empty')}
        getRowKey={(winner) => `${winner.postId}:${winner.platform}`}
        onRowClick={(winner) => onSelectPost(winner.postId)}
      />
      <Pagination
        currentPage={pagination.currentPage}
        totalPages={pagination.totalPages}
        totalItems={isLoading ? undefined : pagination.totalItems}
        totalLabel={translateTotal('winners', { count: pagination.totalItems })}
        onPageChange={pagination.goToPage}
      />
    </div>
  );
}
