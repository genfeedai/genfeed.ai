import {
  computeOutlierBaseline,
  getOutlierMultiple,
  type OutlierMultiple,
} from '@genfeedai/helpers';
import { type TileSource, tilePreview } from './tile-source';

/** A channel's Videos tab: /@handle/videos, /channel/<id>/videos, /c/<name>/videos, /user/<name>/videos. */
const CHANNEL_VIDEOS_PATH =
  /^\/(?:@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)\/videos\/?$/;
const COMPACT_VIEWS = /^([\d.,]+)\s*([KMB])?(?:\s+views?)?$/i;
const RELATIVE_AGE =
  /(?:^|\s)(\d+)\s*(mo(?:nth)?|min(?:ute)?|m|h(?:r|our)?|d(?:ay)?|w(?:k|eek)?|y(?:r|ear)?)s?\s+ago$/i;
const NO_VIEWS = /^no views$/i;
const SEPARATOR = /^[•·]$/;
const THOUSANDS_SEPARATOR = /,/g;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const AGE_UNIT_MS: Record<string, number> = {
  d: DAY_MS,
  day: DAY_MS,
  hour: HOUR_MS,
  minute: MINUTE_MS,
  month: 30 * DAY_MS,
  week: 7 * DAY_MS,
  wk: 7 * DAY_MS,
  year: 365 * DAY_MS,
  h: HOUR_MS,
  hr: HOUR_MS,
  m: MINUTE_MS,
  min: MINUTE_MS,
  mo: 30 * DAY_MS,
  w: 7 * DAY_MS,
  y: 365 * DAY_MS,
  yr: 365 * DAY_MS,
};
const MULTIPLIER: Record<string, number> = {
  B: 1_000_000_000,
  K: 1_000,
  M: 1_000_000,
};
/** Latest videos read for the baseline, as in the outlier library. */
const SCOPE_CONTENT_TYPE = 'video';

export function isChannelVideosPath(pathname: string): boolean {
  return CHANNEL_VIDEOS_PATH.test(pathname);
}

/** "4.4M", "812K", "1,234 views" or "No views" read off the page; null when it is none of these. */
export function parseCompactViews(text: string): number | null {
  const value = text.trim();
  if (NO_VIEWS.test(value)) {
    return 0;
  }
  const match = COMPACT_VIEWS.exec(value);
  if (!match) {
    return null;
  }
  const number = Number.parseFloat(match[1].replace(THOUSANDS_SEPARATOR, ''));
  if (!Number.isFinite(number)) {
    return null;
  }
  return Math.round(number * (MULTIPLIER[match[2]?.toUpperCase()] ?? 1));
}

/** The age YouTube shows ("3d ago", "2w ago", "1mo ago") as a publish time; null when it is not one. */
export function parseRelativeAge(text: string, nowMs: number): number | null {
  const match = RELATIVE_AGE.exec(text.trim());
  if (!match) {
    return null;
  }
  const unit = AGE_UNIT_MS[match[2].toLowerCase()];
  return unit ? nowMs - Number.parseInt(match[1], 10) * unit : null;
}

const VIDEO_ID = /^[\w-]+$/;
const VIDEO_HOST = /(^|\.)youtube\.com$/;

function videoSource(lockup: Element): TileSource {
  const link =
    lockup.querySelector<HTMLAnchorElement>(
      'h3 a[href*="/watch?"], a#video-title',
    ) ?? lockup.querySelector<HTMLAnchorElement>('a[href*="/watch?"]');
  const href = link?.getAttribute('href');
  if (!href || !URL.canParse(href, 'https://www.youtube.com')) return {};
  const target = new URL(href, 'https://www.youtube.com');
  const externalIdentity = target.searchParams.get('v');
  if (
    !VIDEO_HOST.test(target.hostname) ||
    target.pathname !== '/watch' ||
    !externalIdentity ||
    !VIDEO_ID.test(externalIdentity)
  )
    return {};
  const preview = tilePreview(lockup);
  return {
    externalIdentity,
    url: `https://www.youtube.com/watch?v=${externalIdentity}`,
    title:
      link?.title.trim() ||
      lockup.querySelector('h3')?.textContent?.trim() ||
      link?.textContent?.trim() ||
      preview.title,
    thumbnailUrl: preview.thumbnailUrl,
  };
}

export interface ChannelVideo extends TileSource {
  ageText: string;
  element: Element;
  publishedAtMs: number;
  views: number;
  viewsText: string;
}

export interface ChannelVideoScore extends OutlierMultiple {
  baseline: { medianViews: number; sampleSize: number } | null;
  video: ChannelVideo;
}

/**
 * Reads the videos a channel's Videos tab has on screen. Views and age are the
 * last two metadata entries of a video; a video whose numbers do not parse is
 * left out, since a wrong number is worse than no badge.
 */
export function readChannelVideos(
  root: ParentNode,
  nowMs: number,
): ChannelVideo[] {
  const videos: ChannelVideo[] = [];
  for (const lockup of root.querySelectorAll('yt-lockup-view-model')) {
    const entries = [
      ...lockup.querySelectorAll('yt-content-metadata-view-model span'),
    ]
      .filter((entry) => !entry.querySelector('span'))
      .map((entry) => entry.textContent?.trim() ?? '')
      .filter((text) => text && !SEPARATOR.test(text));
    const ageText = entries.at(-1) ?? '';
    const viewsText = entries.at(-2) ?? '';
    const views = parseCompactViews(viewsText);
    const publishedAtMs = parseRelativeAge(ageText, nowMs);
    if (views === null || publishedAtMs === null) {
      continue;
    }
    videos.push({
      ...videoSource(lockup),
      ageText,
      element: lockup,
      publishedAtMs,
      views,
      viewsText,
    });
  }
  return videos;
}

/**
 * Scores each video against the median of the channel's latest matured videos
 * on screen. The page is the only source: nothing is fetched, so there is no
 * YouTube API data in it (#11639).
 */
export function scoreChannelVideos(
  videos: readonly ChannelVideo[],
  channel: string,
  nowMs: number,
): ChannelVideoScore[] {
  if (videos.length === 0) {
    return [];
  }
  const scope = {
    accountId: channel,
    contentType: SCOPE_CONTENT_TYPE,
    organizationId: 'extension',
    platform: 'youtube',
  };
  const result = computeOutlierBaseline({
    nowMs,
    posts: videos.map((video, index) => ({
      ...scope,
      id: String(index),
      isDeleted: false,
      isPinned: null,
      isPromoted: null,
      publishedAtMs: video.publishedAtMs,
      views: video.views,
    })),
    scope,
  });
  const baseline =
    result.median === null
      ? null
      : { medianViews: result.median, sampleSize: result.sampleSize };
  return videos.map((video) => ({
    ...getOutlierMultiple({
      baseline,
      nowMs,
      publishedAtMs: video.publishedAtMs,
      views: video.views,
    }),
    baseline,
    video,
  }));
}
