/**
 * Small copies of the preset covers, shipped with the app so a card never waits
 * for the network. The originals on the CDN are 1024 x 1280.
 */
export const PRESET_COVERS = {
  'ad-ugc-selfie': require('../assets/images/presets/ad-ugc-selfie.webp'),
  'b2b-ad-variation': require('../assets/images/presets/b2b-ad-variation.webp'),
  'b2b-founder-talking-clip': require('../assets/images/presets/b2b-founder-talking-clip.webp'),
  'b2b-product-explainer-clip': require('../assets/images/presets/b2b-product-explainer-clip.webp'),
  'studio-animation': require('../assets/images/presets/studio-animation.webp'),
  'studio-banner': require('../assets/images/presets/studio-banner.webp'),
  'studio-dance': require('../assets/images/presets/studio-dance.webp'),
  'studio-edit-enhance': require('../assets/images/presets/studio-edit-enhance.webp'),
  'studio-meme': require('../assets/images/presets/studio-meme.webp'),
  'studio-profile-picture': require('../assets/images/presets/studio-profile-picture.webp'),
  'studio-youtube-thumbnail': require('../assets/images/presets/studio-youtube-thumbnail.webp'),
} as const satisfies Record<string, number>;

const bundled: Readonly<Record<string, number>> = PRESET_COVERS;

/** A preset added to the catalog after this build falls back to its CDN cover. */
export function presetCover(key: string, url: string): number | string {
  return bundled[key] ?? url;
}
