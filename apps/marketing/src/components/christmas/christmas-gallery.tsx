'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type { ImageLightboxItem } from '@genfeedai/props/layout/image-lightbox.props';
import ImageLightbox from '@ui/layouts/lightbox/ImageLightbox';
import { Button } from '@ui/primitives/button';
import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from 'react';
import ChristmasTile from './christmas-tile';

export interface ChristmasGalleryItem extends ImageLightboxItem {
  lookKey: string;
}

interface ChristmasGalleryActions {
  openLook: (lookKey: string) => void;
}

const ChristmasGalleryContext = createContext<ChristmasGalleryActions | null>(
  null,
);

export interface ChristmasGalleryProviderProps {
  children: ReactNode;
  items: ChristmasGalleryItem[];
}

/** One viewer for the example photos of the landing page: tap a tile, swipe through, zoom in. */
export function ChristmasGalleryProvider({
  children,
  items,
}: ChristmasGalleryProviderProps): React.ReactElement {
  const [index, setIndex] = useState(0);
  const [isOpen, setIsOpen] = useState(false);

  const actions = useMemo<ChristmasGalleryActions>(
    () => ({
      openLook: (lookKey) => {
        const found = items.findIndex((item) => item.lookKey === lookKey);
        if (found >= 0) {
          setIndex(found);
          setIsOpen(true);
        }
      },
    }),
    [items],
  );

  return (
    <ChristmasGalleryContext.Provider value={actions}>
      {children}
      <ImageLightbox
        index={index}
        items={items}
        onClose={() => setIsOpen(false)}
        onIndexChange={setIndex}
        open={isOpen}
      />
    </ChristmasGalleryContext.Provider>
  );
}

export interface ChristmasLookTileProps {
  caption?: string;
  coverUrl?: string;
  label: string;
  lookKey: string;
}

/** A look tile that opens its example photo full size. */
export function ChristmasLookTile({
  caption,
  coverUrl,
  label,
  lookKey,
}: ChristmasLookTileProps): React.ReactElement {
  const actions = useContext(ChristmasGalleryContext);
  const tile = (
    <ChristmasTile caption={caption} coverUrl={coverUrl} lookKey={lookKey} />
  );

  if (!actions || !coverUrl) {
    return tile;
  }

  return (
    <Button
      aria-label={label}
      className="block w-full cursor-zoom-in text-left"
      onClick={() => actions.openLook(lookKey)}
      type="button"
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
    >
      {tile}
    </Button>
  );
}
