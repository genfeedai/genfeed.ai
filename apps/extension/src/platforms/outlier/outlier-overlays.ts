import { createCreatorTileOverlay } from './creator-tile-overlay';
import { instagramReelsAdapter } from './instagram-reels';
import { syncYoutubeOutlierOverlay } from './youtube-channel-overlay';

const instagramOverlay = createCreatorTileOverlay(instagramReelsAdapter);

/** Each site's outlier badges: call on load and after every navigation. */
export function syncOutlierOverlays(): void {
  syncYoutubeOutlierOverlay();
  instagramOverlay.sync();
}
