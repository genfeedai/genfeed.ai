import { focusRingClassName } from '@ui/primitives/focus-ring';

/**
 * One tile frame for every card on the wall: posts and articles share it. The
 * height is fixed and the width is free, so the grid can stretch the tiles of a
 * short last row across it without leaving a gap or making them taller.
 */
export const TILE_CLASS = `group relative block min-h-56 overflow-hidden sm:min-h-64 rounded-lg bg-card outline-media ${focusRingClassName}`;
export const MEDIA_TILE_CLASS = `block rounded-lg ${focusRingClassName}`;
export const PICTURE_CLASS =
  'relative block h-56 overflow-hidden rounded-lg bg-card outline-media sm:h-64';
/** A picture that keeps its media's own frame: its height follows its width. */
export const NATURAL_PICTURE_CLASS =
  'relative block overflow-hidden rounded-lg bg-card outline-media';

// Marks and captions sit on the creator's own picture, so they stay light on
// dark in both themes rather than following the page theme.
export const MARK_CLASS =
  'bg-black/60 text-white backdrop-blur' /* design-system-allow-content-color -- overlay on the creator's media */;
export const CAPTION_CLASS =
  'bg-gradient-to-t from-black/80 to-transparent text-white' /* design-system-allow-content-color -- overlay on the creator's media */;
