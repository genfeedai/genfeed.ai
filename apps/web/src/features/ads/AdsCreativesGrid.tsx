'use client';

import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import { ButtonSize } from '@genfeedai/contracts';
import { formatFullNumber } from '@genfeedai/helpers/formatting/format/format.helper';
import Masonry from '@ui/display/masonry/Masonry';
import { Button } from '@ui/primitives/button';
import { Skeleton } from '@ui/primitives/skeleton';
import { ExternalLink, Repeat2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import AdsEntitySummary from '@/features/ads/AdsEntitySummary';
import {
  formatAdMoney,
  formatAdRate,
  formatAdRoas,
  formatMetaConstant,
  getAdsManagerUrl,
} from '@/features/ads/ads-manager.helpers';
import type {
  AdsCreativeSort,
  AdsCreativesGridProps,
  AdsEntityRow,
} from '@/features/ads/props/ads-manager.props';
import AdsMediaTile from '@/features/research/ads/AdsMediaTile';

/** One page of a brand's own ads by picture, each with its results. */
export default function AdsCreativesGrid({
  account,
  isLoadingPreviews,
  onRemix,
  rows,
  sort,
}: AdsCreativesGridProps) {
  const translate = useTranslations('pages.adsManager');
  const locale = useLocale();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = rows.find((row) => row.id === selectedId);
  const { platform } = account;

  function describe(
    metric: AdsCreativeSort,
    { insights }: AdsEntityRow,
  ): string {
    const amount = insights?.[metric];
    const format = {
      clicks: formatFullNumber,
      conversions: formatFullNumber,
      ctr: (value: number) => formatAdRate(value, locale),
      roas: (value: number) => formatAdRoas(value, locale),
      spend: (value: number) => formatAdMoney(value, account.currency, locale),
    }[metric];
    // A result the platform didn't report stays visibly missing.
    return `${translate(`columns.${metric}`)} ${amount === undefined ? '—' : format(amount)}`;
  }

  if (isLoadingPreviews)
    return (
      <Masonry>
        {rows.map((row) => (
          <Skeleton className="aspect-[4/5] w-full" key={row.id} />
        ))}
      </Masonry>
    );

  return (
    <>
      <Masonry>
        {rows.map((row) => {
          const { creative } = row;
          const image = creative?.imageUrl ?? creative?.thumbnailUrl;
          return (
            <AdsMediaTile
              body={creative?.body ?? translate('creatives.noPreview')}
              detail={[
                describe('spend', row),
                describe('ctr', row),
                describe('roas', row),
              ].join(' · ')}
              eyebrow={formatMetaConstant(row.status)}
              isSelected={row.id === selectedId}
              key={row.id}
              media={
                image
                  ? {
                      alt: translate('creativeAlt', { name: row.name }),
                      isVideo: Boolean(creative?.videoId),
                      src: image,
                    }
                  : null
              }
              onOpen={() => setSelectedId(row.id)}
              openLabel={translate('creatives.open', { name: row.name })}
              overflow={[
                {
                  href: getAdsManagerUrl(platform, 'ad', account.id, row.id),
                  icon: <ExternalLink className="size-4" />,
                  id: 'open-in-platform',
                  isExternal: true,
                  label: translate('openInPlatform', {
                    manager: translate(`managers.${platform}`),
                  }),
                },
              ]}
              platform={platform}
              primaryAction={
                onRemix ? (
                  <Button
                    className="w-full"
                    icon={<Repeat2 className="size-3.5" />}
                    label={translate('creatives.remix')}
                    onClick={() => {
                      // The remake opens in the same sidebar.
                      setSelectedId(null);
                      onRemix(row);
                    }}
                    size={ButtonSize.SM}
                    wrapperClassName="flex-1"
                  />
                ) : undefined
              }
              stat={describe(sort, row)}
              testId={`ads-creative-${row.id}`}
              title={row.name}
              videoLabel={translate('creatives.video')}
            />
          );
        })}
      </Masonry>
      <ContextSidebarPanel
        onClose={() => setSelectedId(null)}
        selection={
          selected
            ? {
                id: selected.id,
                kind: 'asset',
                origin: 'user',
                subtitle: formatMetaConstant(selected.status),
                title: selected.name,
              }
            : null
        }
      >
        {selected ? (
          <AdsEntitySummary account={account} level="ad" row={selected} />
        ) : null}
      </ContextSidebarPanel>
    </>
  );
}
