import { createCreatorTileOverlay } from './creator-tile-overlay';
import { instagramReelsAdapter } from './instagram-reels';
import { tiktokProfileAdapter } from './tiktok-profile';
import { createXProfileOverlay } from './x-profile-overlay';
import {
  stopYoutubeOutlierOverlay,
  syncYoutubeOutlierOverlay,
} from './youtube-channel-overlay';

const xOverlay = createXProfileOverlay();
const instagramOverlay = createCreatorTileOverlay(instagramReelsAdapter);
const tiktokOverlay = createCreatorTileOverlay(tiktokProfileAdapter);

/** Each site's outlier badges: call on load and after every navigation. */
export function syncOutlierOverlays(): void {
  syncYoutubeOutlierOverlay();
  xOverlay.sync();
  instagramOverlay.sync();
  tiktokOverlay.sync();
}

export function stopOutlierOverlays(): void {
  xOverlay.stop();
  instagramOverlay.stop();
  tiktokOverlay.stop();
  stopYoutubeOutlierOverlay();
}
