import { Platform } from '@genfeedai/contracts';
import type { CreatorTile, CreatorTileAdapter } from './creator-tile-overlay';
import { tilePreview } from './tile-source';
import { parseCompactViews } from './youtube-channel-scan';

/** A creator's profile: /@<handle>. The grid shows each video's views. */
const PROFILE_PATH = /^\/@[^/]+\/?$/;
/** A video tile links to /@<handle>/video/<id>. */
const VIDEO_HREF = /^\/@([^/]+)\/video\/(\d+)\/?$/;
const TILE_SELECTOR = '[data-e2e="user-post-item"]';
const VIEWS_SELECTOR = '[data-e2e="video-views"]';
const VIDEO_LINK_SELECTOR = 'a[href*="/video/"]';

export function isTiktokProfilePath(pathname: string): boolean {
  return PROFILE_PATH.test(pathname);
}

/**
 * The views on each video tile of a profile. A tile whose count does not parse
 * is left out, since a wrong number is worse than no badge.
 */
export function readTiktokProfileTiles(root: ParentNode): CreatorTile[] {
  const tiles: CreatorTile[] = [];
  for (const tile of root.querySelectorAll<HTMLElement>(TILE_SELECTOR)) {
    const href = tile.querySelector(VIDEO_LINK_SELECTOR)?.getAttribute('href');
    if (!href || !URL.canParse(href, 'https://www.tiktok.com')) continue;
    const target = new URL(href, 'https://www.tiktok.com');
    const match = VIDEO_HREF.exec(target.pathname);
    if (!match || !tiktokProfileAdapter.hostname.test(target.hostname))
      continue;
    const [, handle, externalIdentity] = match;
    const views = parseCompactViews(
      tile.querySelector(VIEWS_SELECTOR)?.textContent?.trim() ?? '',
    );
    if (handle && views !== null) {
      tiles.push({
        ...tilePreview(tile),
        handle: decodeURIComponent(handle),
        mount: tile,
        views,
        externalIdentity,
        url: `https://www.tiktok.com/@${handle}/video/${externalIdentity}`,
      });
    }
  }
  return tiles;
}

export const tiktokProfileAdapter: CreatorTileAdapter = {
  hostname: /(^|\.)tiktok\.com$/,
  isPage: isTiktokProfilePath,
  note: "Calculated by Genfeed from this video's views and the creator's typical video, not provided by TikTok.",
  noun: 'video',
  platform: Platform.TIKTOK,
  readTiles: readTiktokProfileTiles,
};
