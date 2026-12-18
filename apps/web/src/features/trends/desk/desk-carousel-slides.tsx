'use client';

import { CarouselContent, CarouselItem } from '@ui/primitives/carousel';
import Image from 'next/image';
import type { DeskCarouselSlidesProps } from '@/features/trends/props/discovery-desk.props';

/**
 * The slides of a multi-image post. The first is the tile's own preview, which
 * sets the frame; the rest fill that frame, so swiping never moves the grid.
 */
export default function DeskCarouselSlides({
  children,
  urls,
}: DeskCarouselSlidesProps) {
  return (
    <CarouselContent className="ml-0">
      <CarouselItem className="pl-0">{children}</CarouselItem>
      {urls.slice(1).map((url) => (
        <CarouselItem className="relative bg-muted pl-0" key={url}>
          <Image
            alt=""
            className="object-cover"
            fill
            sizes="(min-width: 1280px) 25vw, (min-width: 768px) 33vw, 100vw"
            src={url}
            unoptimized
          />
        </CarouselItem>
      ))}
    </CarouselContent>
  );
}
