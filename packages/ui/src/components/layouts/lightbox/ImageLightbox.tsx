'use client';

import type { ImageLightboxProps } from '@genfeedai/props/layout/image-lightbox.props';
import dynamic from 'next/dynamic';

// The viewer and its zoom plugin load only when a visitor opens a photo.
const ImageLightboxView = dynamic(() => import('./ImageLightboxView'), {
  ssr: false,
});

/**
 * Full-size viewer for plain image URLs: tap a photo, swipe between photos,
 * pinch or double-tap to zoom. Public pages use it where there is no signed-in
 * library to authorize media from; the app's library uses `MediaLightbox`.
 */
export default function ImageLightbox(props: ImageLightboxProps) {
  if (!props.open || props.items.length === 0) {
    return null;
  }
  return <ImageLightboxView {...props} />;
}
