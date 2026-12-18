import {
  closeOutlierCard,
  createOutlierBadge,
  isOwnMutation,
} from './outlier-badge';
import { isOutlierShown } from './outlier-settings';
import { watchOutlierSettings } from './outlier-settings-watch';
import {
  type ChannelVideoScore,
  isChannelVideosPath,
  readChannelVideos,
  scoreChannelVideos,
} from './youtube-channel-scan';

const SCAN_DEBOUNCE_MS = 300;
const THUMBNAIL_SELECTOR = 'yt-thumbnail-view-model';
const KEY_ATTRIBUTE = 'data-genfeed-outlier-key';
const CHANNEL_NAME_SELECTOR = 'yt-page-header-view-model h1, #channel-name h1';
const YOUTUBE_HOST = /(^|\.)youtube\.com$/;
const BADGE_INSET_PX = 6;

const NOTE =
  'Calculated by Genfeed from the numbers on this page, not provided by YouTube.';

let readSettings: ReturnType<typeof watchOutlierSettings> | null = null;
let observer: MutationObserver | null = null;
let scanTimer: number | undefined;
let isStarted = false;

function channelName(): string {
  const heading = document
    .querySelector(CHANNEL_NAME_SELECTOR)
    ?.textContent?.trim();
  if (heading) {
    return heading;
  }
  const [segment = ''] = location.pathname.split('/').filter(Boolean);
  return decodeURIComponent(segment);
}

function removeBadges(): void {
  closeOutlierCard();
  for (const host of document.querySelectorAll(`[${KEY_ATTRIBUTE}]`)) {
    host.remove();
  }
}

function placeBadge(score: ChannelVideoScore, creator: string): void {
  const thumbnail = score.video.element.querySelector(THUMBNAIL_SELECTOR);
  if (!thumbnail) {
    return;
  }
  const key = [
    score.state,
    score.ratio,
    score.video.views,
    score.video.ageText,
    score.video.url,
    score.video.title,
    score.video.thumbnailUrl,
    score.baseline?.medianViews,
    score.baseline?.sampleSize,
    creator,
  ].join(':');
  const existing = thumbnail.querySelector(`:scope > [${KEY_ATTRIBUTE}]`);
  if (existing?.getAttribute(KEY_ATTRIBUTE) === key) {
    return;
  }
  existing?.remove();
  const host = createOutlierBadge({
    ageText: score.video.ageText,
    url: score.video.url,
    title: score.video.title,
    thumbnailUrl: score.video.thumbnailUrl,
    externalIdentity: score.video.externalIdentity,
    platform: 'youtube',
    authorHandle: location.pathname.startsWith('/@')
      ? location.pathname.split('/')[1].slice(1)
      : undefined,
    creator,
    note: NOTE,
    noun: 'video',
    score,
    views: score.video.views,
  });
  host.setAttribute(KEY_ATTRIBUTE, key);
  host.style.position = 'absolute';
  host.style.top = `${BADGE_INSET_PX}px`;
  host.style.left = `${BADGE_INSET_PX}px`;
  host.style.zIndex = '10';
  if (getComputedStyle(thumbnail).position === 'static') {
    (thumbnail as HTMLElement).style.position = 'relative';
  }
  thumbnail.append(host);
}

function scan(): void {
  scanTimer = undefined;
  if (
    !readSettings?.current().showOutlierScores ||
    !isChannelVideosPath(location.pathname)
  ) {
    removeBadges();
    return;
  }
  const nowMs = Date.now();
  const creator = channelName();
  const scores = scoreChannelVideos(
    readChannelVideos(document, nowMs),
    creator,
    nowMs,
  );
  const shown = new Set<Element>();
  for (const score of scores) {
    if (isOutlierShown(score, readSettings?.current().minTier ?? 'all')) {
      shown.add(score.video.element);
      placeBadge(score, creator);
    }
  }
  for (const host of document.querySelectorAll(`[${KEY_ATTRIBUTE}]`)) {
    const lockup = host.closest('yt-lockup-view-model');
    if (!lockup || !shown.has(lockup)) {
      host.remove();
    }
  }
}

function scheduleScan(): void {
  window.clearTimeout(scanTimer);
  scanTimer = window.setTimeout(scan, SCAN_DEBOUNCE_MS);
}

/**
 * Badges the videos on a YouTube channel's Videos tab. It reads only what the
 * page shows (nothing is fetched from YouTube or from Genfeed), and does
 * nothing on any other page. Call it again after a navigation.
 */
export function syncYoutubeOutlierOverlay(): void {
  if (!YOUTUBE_HOST.test(location.hostname)) {
    return;
  }
  if (!isStarted) {
    isStarted = true;
    observer = new MutationObserver((mutations) => {
      if (!mutations.every(isOwnMutation)) scheduleScan();
    });
    readSettings = watchOutlierSettings(refresh);
    return;
  }
  refresh();
}

function refresh() {
  observer?.disconnect();
  window.clearTimeout(scanTimer);

  if (document.hidden) return;
  if (
    !isChannelVideosPath(location.pathname) ||
    !readSettings?.current().showOutlierScores
  ) {
    removeBadges();
    return;
  }
  observer?.observe(document.body, { childList: true, subtree: true });
  scheduleScan();
}

export function stopYoutubeOutlierOverlay(): void {
  observer?.disconnect();
  readSettings?.stop();
  window.clearTimeout(scanTimer);
  isStarted = false;
  readSettings = null;
  observer = null;
}
