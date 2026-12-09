import { focusRingClassName } from '@ui/primitives/focus-ring';

/** One tile frame for every card on the wall: posts and articles share it. */
export const TILE_CLASS = `group relative block aspect-[4/5] overflow-hidden rounded-lg bg-card outline-media ${focusRingClassName}`;
export const MEDIA_TILE_CLASS = `block rounded-lg ${focusRingClassName}`;
export const PICTURE_CLASS =
  'relative block aspect-[4/5] overflow-hidden rounded-lg bg-card outline-media';

// Marks and captions sit on the creator's own picture, so they stay light on
// dark in both themes rather than following the page theme.
export const MARK_CLASS =
  'bg-black/60 text-white backdrop-blur' /* design-system-allow-content-color -- overlay on the creator's media */;
export const CAPTION_CLASS =
  'bg-gradient-to-t from-black/80 to-transparent text-white' /* design-system-allow-content-color -- overlay on the creator's media */;
