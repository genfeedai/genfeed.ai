import { Platform } from '@genfeedai/contracts';
import type { CreatorTile, CreatorTileAdapter } from './creator-tile-overlay';
import { parseCompactViews } from './youtube-channel-scan';

/** A creator's Reels tab: /<handle>/reels/. The profile grid shows no views, only this tab does. */
const REELS_TAB_PATH = /^\/([A-Za-z0-9._]+)\/reels\/?$/;
/** A reel tile links to /<handle>/reel/<id>/. */
const REEL_HREF = /^\/([A-Za-z0-9._]+)\/reel\/[A-Za-z0-9_-]+\/?$/;
const REEL_LINK_SELECTOR = 'a[href*="/reel/"]';
const NOT_A_HANDLE = new Set(['explore', 'reels', 'reel', 'p', 'stories']);

export function isInstagramReelsPath(pathname: string): boolean {
  const handle = REELS_TAB_PATH.exec(pathname)?.[1];
  return handle !== undefined && !NOT_A_HANDLE.has(handle.toLowerCase());
}

/**
 * The views on a reel tile: the visible count that is not in the hidden
 * likes-and-comments list. A tile whose count does not parse is left out,
 * since a wrong number is worse than no badge.
 */
export function readInstagramReelTiles(root: ParentNode): CreatorTile[] {
  const tiles: CreatorTile[] = [];
  for (const link of root.querySelectorAll(REEL_LINK_SELECTOR)) {
    const handle = REEL_HREF.exec(link.getAttribute('href') ?? '')?.[1];
    if (!handle) {
      continue;
    }
    const counts = [...link.querySelectorAll('span')]
      .filter((span) => !span.closest('ul'))
      .map((span) => span.textContent?.trim() ?? '')
      .filter(Boolean);
    const views = parseCompactViews(counts.at(-1) ?? '');
    if (views !== null) {
      tiles.push({ handle, mount: link, views });
    }
  }
  return tiles;
}

export const instagramReelsAdapter: CreatorTileAdapter = {
  hostname: /(^|\.)instagram\.com$/,
  isPage: isInstagramReelsPath,
  note: "Calculated by Genfeed from this reel's views and the creator's typical reel, not provided by Instagram.",
  noun: 'reel',
  platform: Platform.INSTAGRAM,
  readTiles: readInstagramReelTiles,
};
