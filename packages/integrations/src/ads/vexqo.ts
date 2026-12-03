import { normalizeMetaAdLibraryRecord } from './meta-ad-library';
import { archiveObject } from './public-archive';
import type { NormalizedPaidCreativeRecord } from './types';

const NUMERIC_ID_PATTERN = /^\d+$/;
const TEMPLATE_PATTERN = /\{\{.*?\}\}/;

function text(value: unknown): string | undefined {
  return typeof value === 'string' &&
    value.trim() &&
    !TEMPLATE_PATTERN.test(value)
    ? value.trim()
    : undefined;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function urls(values: unknown[]): string[] {
  return [
    ...new Set(
      values.flatMap((value) => {
        if (typeof value !== 'string') return [];
        try {
          const url = new URL(value);
          return ['https:', 'http:'].includes(url.protocol) ? [value] : [];
        } catch {
          return [];
        }
      }),
    ),
  ];
}

function date(value: unknown): string | undefined {
  const candidate = text(value);
  if (!candidate) return undefined;
  const parsed = new Date(candidate);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

/** Vexqo /facebook/ads?view=compact, documented at https://api.vexqo.dev/docs.
 * One Genfeed row represents one library ad, not each possible rendered variant.
 */
export function normalizeVexqoMetaAd(
  value: unknown,
): NormalizedPaidCreativeRecord | undefined {
  const row = archiveObject(value);
  const id = text(row.ad_archive_id);
  if (!id || !NUMERIC_ID_PATTERN.test(id)) return undefined;
  const groups = list(row.creatives).map(archiveObject);
  const primary =
    groups.find((group) => group.source === 'snapshot') ?? groups[0] ?? {};
  const extras = archiveObject(row.extra_assets);
  const imageUrls = urls(
    groups
      .flatMap((group) => list(group.images))
      .concat(list(extras.images).map((asset) => archiveObject(asset).url)),
  );
  const videoUrls = urls(
    groups
      .flatMap((group) => list(group.videos))
      .concat(list(extras.videos).map((asset) => archiveObject(asset).url)),
  );
  const normalized = normalizeMetaAdLibraryRecord({
    adArchiveId: id,
    adFormat: text(row.format),
    bodyText: text(primary.text),
    creativeMediaUrls: [...videoUrls, ...imageUrls],
    ctaText: text(primary.cta),
    endDate: row.is_active === false ? date(row.ended_at) : undefined,
    headlineText: text(primary.title),
    isActive: typeof row.is_active === 'boolean' ? row.is_active : undefined,
    landingPageUrl: urls([primary.destination_url])[0],
    pageId: text(row.page_id),
    pageName: text(row.page_name),
    publisherPlatforms: list(row.publisher_platform).flatMap(
      (platform) => text(platform) ?? [],
    ),
    startDate: date(row.started_at),
  });
  return {
    ...normalized,
    archiveUrl: `https://www.facebook.com/ads/library/?id=${id}`,
    creativeContent:
      groups
        .map((group) =>
          [text(group.text), text(group.title), text(group.description)]
            .filter(Boolean)
            .join('\n'),
        )
        .filter(Boolean)
        .join('\n\n') || undefined,
    creativeType: text(row.format)?.toLowerCase().includes('carousel')
      ? 'carousel'
      : videoUrls.length
        ? 'video'
        : imageUrls.length
          ? 'image'
          : normalized.creativeType,
    imageUrls,
    videoUrls,
  };
}
