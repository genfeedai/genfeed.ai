'use client';

import { ButtonVariant, LibraryShelf } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createLibraryShelfRoute,
} from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type { OverviewCard } from '@genfeedai/contracts/interfaces/ui/overview-card.interface';
import { useAuthorizedMediaPreview } from '@genfeedai/hooks/media/use-authorized-media-preview';
import {
  getIngredientPreviewUrl,
  isPlaceholderPreviewUrl,
  isRasterPreviewUrl,
} from '@genfeedai/utils/media/ingredient-preview.util';
import { isVideoIngredient } from '@genfeedai/utils/media/ingredient-type.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import { Button } from '@ui/primitives/button';
import { ClipboardCheck, Library, ScanFace, TriangleAlert } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import OverviewLayout from '@/components/overview/OverviewLayout';
import { useLibraryRecent } from '@/features/library/hooks/use-library-recent';
import { useLibrarySummary } from '@/features/library/hooks/use-library-summary';
import type { LibraryOverviewProps } from '@/features/library/props/library-overview.props';

const RECENT_ROUTE = APP_ROUTES.LIBRARY.RECENT;
const STARRED_ROUTE = APP_ROUTES.LIBRARY.STARRED;

/** Static authorized posters keep playback code out of the Overview entry bundle. */
function RecentAssetThumbnail({ item }: { item: IIngredient }) {
  const grant = useAuthorizedMediaPreview(item);
  const candidate = grant
    ? grant.state === 'READY' && grant.url
      ? grant.thumbnailUrl || (!isVideoIngredient(item) ? grant.url : undefined)
      : undefined
    : isVideoIngredient(item)
      ? item.thumbnailUrl
      : getIngredientPreviewUrl(item);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const src =
    isRasterPreviewUrl(candidate) &&
    !isPlaceholderPreviewUrl(candidate) &&
    candidate !== failedUrl
      ? candidate
      : undefined;
  return src ? (
    <Image
      alt=""
      src={src}
      fill
      sizes="(min-width: 1024px) 160px, 33vw"
      className="object-cover"
      unoptimized
      onError={() => setFailedUrl(src)}
    />
  ) : (
    <Library
      aria-hidden
      className="absolute inset-0 m-auto size-6 text-muted-foreground"
    />
  );
}

/**
 * #5502 Library home: what needs attention and where to jump in. Every count
 * links into Assets with the matching filter, so the Overview never becomes a
 * second browser or a per-type tile grid (type stays a filter).
 */
export default function LibraryOverview({
  scope: _scope,
}: LibraryOverviewProps) {
  const locale = useLocale();
  const translate = useTranslations('pages.library.overview');
  const { href } = useOrgUrl();
  const { summary, isLoading, error } = useLibrarySummary();
  const recent = useLibraryRecent(summary);

  const needsReview = summary?.byShelf[LibraryShelf.NEEDS_REVIEW] ?? 0;
  const failed = summary?.byShelf[LibraryShelf.FAILED] ?? 0;
  const starred = summary?.starredCount ?? 0;
  const total = summary?.total ?? 0;

  const kpiItems = [
    {
      isLoading,
      label: translate('kpi.total'),
      value: total,
    },
    {
      isLoading,
      label: translate('kpi.needsReview'),
      value: needsReview,
    },
    {
      isLoading,
      label: translate('kpi.failed'),
      value: failed,
      tone: failed > 0 ? ('destructive' as const) : undefined,
    },
    {
      isLoading,
      label: translate('cards.starred.label'),
      value: starred,
    },
  ];

  const cards: OverviewCard[] = [
    {
      color: 'bg-categorical-emerald/10 text-categorical-emerald',
      cta: translate('cards.review.cta'),
      description:
        needsReview > 0
          ? translate('cards.review.pending', { count: needsReview })
          : translate('cards.review.empty'),
      href: href(createLibraryShelfRoute(LibraryShelf.NEEDS_REVIEW)),
      icon: ClipboardCheck,
      id: 'needs-review',
      label: translate('cards.review.label'),
    },
    ...(failed > 0
      ? [
          {
            color: 'bg-destructive/10 text-destructive',
            cta: translate('cards.failed.cta'),
            description: translate('cards.failed.description', {
              count: failed,
            }),
            href: href(createLibraryShelfRoute(LibraryShelf.FAILED)),
            icon: TriangleAlert,
            id: 'failed',
            label: translate('cards.failed.label'),
          },
        ]
      : []),
    {
      color: 'bg-categorical-violet/10 text-categorical-violet',
      cta: translate('cards.references.cta'),
      description: translate('cards.references.description'),
      href: href(APP_ROUTES.LIBRARY.REFERENCES),
      icon: ScanFace,
      id: 'references',
      label: translate('cards.references.label'),
    },
  ];

  return (
    <OverviewLayout
      actionsTitle={translate('actionsTitle')}
      cards={cards}
      header={
        <KPISection
          className="mb-0"
          error={error ? translate('error') : null}
          gridCols={{ desktop: 4, mobile: 2 }}
          isLoading={isLoading}
          items={kpiItems}
        />
      }
      icon={Library}
      label={translate('title')}
    >
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">
              {translate('recentTitle')}
            </h2>
            <p className="text-sm text-muted-foreground">
              {translate('recentDescription')}
            </p>
          </div>
          <div className="flex gap-4 text-sm">
            <Link href={href(STARRED_ROUTE)}>
              {translate('cards.starred.cta')}
            </Link>
            <Link href={href(RECENT_ROUTE)}>
              {translate('cards.recent.cta')}
            </Link>
          </div>
        </div>
        {recent.error ? (
          <div role="alert" className="rounded-lg border p-4">
            <p>{translate('recentError')}</p>
            <Button
              variant={ButtonVariant.GHOST}
              onClick={() => recent.refresh()}
            >
              {translate('retry')}
            </Button>
          </div>
        ) : recent.isLoading ? (
          <p role="status" className="text-sm text-muted-foreground">
            {translate('recentLoading')}
          </p>
        ) : recent.items.length === 0 ? (
          <p className="rounded-lg border p-6 text-sm text-muted-foreground">
            {translate('recentEmpty')}
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {recent.items.map((item) => (
              <Link
                key={item.id}
                href={href(
                  `${APP_ROUTES.LIBRARY.ASSETS}?asset=${encodeURIComponent(item.id)}`,
                )}
                className="overflow-hidden rounded-xl border bg-card focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="relative aspect-square bg-muted">
                  <RecentAssetThumbnail item={item} />
                </div>
                <div className="space-y-1 p-3">
                  <p className="truncate text-sm font-medium">
                    {item.metadataLabel || translate('untitled')}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {item.category} ·{' '}
                    <time dateTime={String(item.createdAt)}>
                      {new Date(item.createdAt).toLocaleDateString(locale, {
                        timeZone: 'UTC',
                      })}
                    </time>
                  </p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </OverviewLayout>
  );
}
