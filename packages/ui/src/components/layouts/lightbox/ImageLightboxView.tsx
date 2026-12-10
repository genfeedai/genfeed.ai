'use client';

import type { ImageLightboxProps } from '@genfeedai/props/layout/image-lightbox.props';
import Lightbox from 'yet-another-react-lightbox';
import Counter from 'yet-another-react-lightbox/plugins/counter';
import Zoom from 'yet-another-react-lightbox/plugins/zoom';
import 'yet-another-react-lightbox/plugins/counter.css';
import 'yet-another-react-lightbox/styles.css';

/** The viewer itself; `ImageLightbox` loads it on demand, client side only. */
export default function ImageLightboxView({
  index,
  items,
  onClose,
  onIndexChange,
}: ImageLightboxProps) {
  const safeIndex = Math.min(Math.max(0, index), Math.max(0, items.length - 1));

  return (
    <Lightbox
      animation={{ fade: 250 }}
      carousel={{ finite: true }}
      close={onClose}
      controller={{ closeOnBackdropClick: true }}
      index={safeIndex}
      on={{ view: ({ index: viewed }) => onIndexChange?.(viewed) }}
      open
      plugins={[Zoom, Counter]}
      render={{
        buttonNext: items.length <= 1 ? () => null : undefined,
        buttonPrev: items.length <= 1 ? () => null : undefined,
      }}
      slides={items.map((item) => ({
        alt: item.alt,
        height: item.height,
        src: item.src,
        width: item.width,
      }))}
      zoom={{ doubleTapDelay: 300, maxZoomPixelRatio: 3, scrollToZoom: true }}
    />
  );
}
