import type { OutlierLibraryListedPlatform } from '@genfeedai/contracts/interfaces/analytics/outlier-library.interface';
import { getOutlierMultiple } from '@genfeedai/helpers';
import { getCreatorBaselines } from './creator-baseline-client';
import {
  closeOutlierCard,
  createOutlierBadge,
  isOwnMutation,
} from './outlier-badge';
import { isOutlierShown } from './outlier-settings';
import { watchOutlierSettings } from './outlier-settings-watch';
import type { TileSource } from './tile-source';

const SCAN_DEBOUNCE_MS = 300;
const KEY_ATTRIBUTE = 'data-genfeed-outlier-key';
const BADGE_INSET_PX = 6;

/** A post tile on a creator's page, with the views the page shows on it. */
export interface CreatorTile extends TileSource {
  /** The creator the post belongs to. */
  handle: string;
  /** The element the badge is added to; it must be the tile's positioned box. */
  mount: Element;
  views: number;
}

/**
 * One site's creator page: where its tiles are and what they show. The
 * creator's typical post comes from the outlier library, since the page does
 * not show enough posts, or their ages, to work it out.
 */
export interface CreatorTileAdapter {
  hostname: RegExp;
  /** What the score is calculated from, said in the card. */
  note: string;
  /** The kind of post, as a reader says it: "reel". */
  noun: string;
  platform: Extract<OutlierLibraryListedPlatform, 'instagram' | 'tiktok'>;
  isPage(pathname: string): boolean;
  readTiles(root: ParentNode): CreatorTile[];
}

function removeBadges(): void {
  closeOutlierCard();
  for (const host of document.querySelectorAll(`[${KEY_ATTRIBUTE}]`)) {
    host.remove();
  }
}

/**
 * Badges the tiles of one site's creator pages. Call `sync` on load and after
 * every navigation; it does nothing on any other page.
 */
export function createCreatorTileOverlay(adapter: CreatorTileAdapter): {
  stop: () => void;
  sync: () => void;
} {
  let observer: MutationObserver | null = null;
  let settings: ReturnType<typeof watchOutlierSettings> | null = null;
  let scanTimer: number | undefined;
  let scanId = 0;
  let isStarted = false;

  async function scan(): Promise<void> {
    scanTimer = undefined;
    const current = settings?.current();
    if (!current?.showOutlierScores || !adapter.isPage(location.pathname)) {
      scanId++;
      removeBadges();
      return;
    }
    const id = ++scanId;
    const tiles = adapter.readTiles(document);
    const baselines = await getCreatorBaselines(
      adapter.platform,
      tiles.map((tile) => tile.handle),
    );
    // A newer scan, or a navigation, took over while the baselines loaded.
    if (id !== scanId || !adapter.isPage(location.pathname)) {
      return;
    }
    const nowMs = Date.now();
    const shown = new Set<Element>();
    for (const tile of tiles) {
      const baseline = baselines.get(tile.handle.toLowerCase()) ?? null;
      const score = getOutlierMultiple({
        baseline: baseline
          ? {
              medianViews: baseline.medianViews,
              sampleSize: baseline.sampleSize,
            }
          : null,
        nowMs,
        publishedAtMs: null,
        views: tile.views,
      });
      if (!isOutlierShown(score, current.minTier)) {
        continue;
      }
      shown.add(tile.mount);
      placeBadge(tile, {
        ...score,
        baseline: baseline
          ? {
              medianViews: baseline.medianViews,
              sampleSize: baseline.sampleSize,
            }
          : null,
      });
    }
    for (const host of document.querySelectorAll(`[${KEY_ATTRIBUTE}]`)) {
      if (!host.parentElement || !shown.has(host.parentElement)) {
        host.remove();
      }
    }
  }

  function placeBadge(
    tile: CreatorTile,
    score: Parameters<typeof createOutlierBadge>[0]['score'],
  ): void {
    const key = [
      tile.handle,
      tile.views,
      tile.url,
      tile.title,
      tile.thumbnailUrl,
      score.state,
      score.ratio,
      score.baseline?.medianViews,
      score.baseline?.sampleSize,
    ].join(':');
    const existing = tile.mount.querySelector(`:scope > [${KEY_ATTRIBUTE}]`);
    if (existing?.getAttribute(KEY_ATTRIBUTE) === key) {
      return;
    }
    existing?.remove();
    const host = createOutlierBadge({
      ageText: null,
      platform: adapter.platform,
      authorHandle: tile.handle,
      url: tile.url,
      title: tile.title,
      externalIdentity: tile.externalIdentity,
      thumbnailUrl: tile.thumbnailUrl,
      creator: `@${tile.handle}`,
      note: adapter.note,
      noun: adapter.noun,
      score,
      views: tile.views,
    });
    host.setAttribute(KEY_ATTRIBUTE, key);
    host.style.position = 'absolute';
    host.style.top = `${BADGE_INSET_PX}px`;
    host.style.right = `${BADGE_INSET_PX}px`;
    host.style.zIndex = '10';
    tile.mount.append(host);
  }

  function scheduleScan(): void {
    window.clearTimeout(scanTimer);
    scanTimer = window.setTimeout(() => void scan(), SCAN_DEBOUNCE_MS);
  }

  function sync(): void {
    if (!adapter.hostname.test(location.hostname)) {
      return;
    }
    if (!isStarted) {
      isStarted = true;
      observer = new MutationObserver((mutations) => {
        if (!mutations.every(isOwnMutation)) scheduleScan();
      });
      settings = watchOutlierSettings(refresh);
      return;
    }
    refresh();
  }

  function refresh() {
    observer?.disconnect();
    window.clearTimeout(scanTimer);
    scanId++;
    if (document.hidden) return;
    if (
      !adapter.isPage(location.pathname) ||
      !settings?.current().showOutlierScores
    ) {
      removeBadges();
      return;
    }
    observer?.observe(document.body, { childList: true, subtree: true });
    scheduleScan();
  }

  /** Stops watching the page and the settings; the badges already on the page stay. */
  function stop(): void {
    observer?.disconnect();
    settings?.stop();
    settings = null;
    observer = null;
    window.clearTimeout(scanTimer);
    scanId++;
    isStarted = false;
  }

  return { stop, sync };
}
