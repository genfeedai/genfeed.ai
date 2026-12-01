import { GENFEED_HOST_ATTRIBUTE } from '~theme/content-theme';
import { EXTENSION_SETTINGS_STORAGE_KEY } from '~theme/theme-storage';
import { closeOutlierCard, createOutlierBadge } from './outlier-badge';
import {
  DEFAULT_OUTLIER_SETTINGS,
  type OutlierSettings,
  readOutlierSettings,
} from './outlier-settings';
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

let settings: OutlierSettings = DEFAULT_OUTLIER_SETTINGS;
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

function isShown(score: ChannelVideoScore): boolean {
  if (score.state === 'nodata') {
    return false;
  }
  if (settings.minTier === 'all') {
    return true;
  }
  if (score.state !== 'ready') {
    return false;
  }
  return settings.minTier === 'breakout'
    ? score.tier === 'breakout'
    : score.tier === 'breakout' || score.tier === 'outlier';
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
    creator,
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
  if (!settings.showOutlierScores || !isChannelVideosPath(location.pathname)) {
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
    if (isShown(score)) {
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

function isOwnMutation(mutation: MutationRecord): boolean {
  const nodes = [...mutation.addedNodes, ...mutation.removedNodes];
  return (
    nodes.length > 0 &&
    nodes.every(
      (node) =>
        node instanceof Element && node.hasAttribute(GENFEED_HOST_ATTRIBUTE),
    )
  );
}

function applyStoredSettings(stored: unknown): void {
  settings = readOutlierSettings(stored);
  scheduleScan();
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
      if (
        isChannelVideosPath(location.pathname) &&
        !mutations.every(isOwnMutation)
      ) {
        scheduleScan();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    chrome.storage.onChanged.addListener((changes, area) => {
      const change = changes[EXTENSION_SETTINGS_STORAGE_KEY];
      if (area === 'local' && change) {
        applyStoredSettings(change.newValue);
      }
    });
    void chrome.storage.local
      .get(EXTENSION_SETTINGS_STORAGE_KEY)
      .then((result) =>
        applyStoredSettings(result[EXTENSION_SETTINGS_STORAGE_KEY]),
      );
    return;
  }
  scheduleScan();
}
