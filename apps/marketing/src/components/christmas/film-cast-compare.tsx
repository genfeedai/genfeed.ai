'use client';

import { Badge } from '@ui/primitives/badge';
import { Slider } from '@ui/primitives/slider';
import Image from 'next/image';
import { useState } from 'react';

export interface FilmCastCompareProps {
  /** The character drawn from the photo, shown on the right of the divider. */
  characterSrc: string;
  /** Names the slider: what dragging it does. */
  dragLabel: string;
  inFilmLabel: string;
  photoSrc: string;
  yourPhotoLabel: string;
}

const START = 50;

/**
 * One person's photo over the character drawn from it, split by a divider
 * the visitor drags. On a phone the slider sits under the picture, so a swipe
 * on the picture still scrolls to the next person.
 */
export function FilmCastCompare({
  characterSrc,
  dragLabel,
  inFilmLabel,
  photoSrc,
  yourPhotoLabel,
}: FilmCastCompareProps) {
  const [split, setSplit] = useState(START);
  return (
    <figure className="relative">
      <div className="relative aspect-[4/5] overflow-hidden rounded-2xl bg-card">
        <Image
          alt=""
          className="object-cover"
          fill
          sizes="(max-width: 768px) 80vw, 33vw"
          src={characterSrc}
        />
        <Image
          alt=""
          className="object-cover"
          fill
          sizes="(max-width: 768px) 80vw, 33vw"
          src={photoSrc}
          style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-card shadow-lg"
          style={{ left: `${split}%` }}
        />
        <Badge
          casing="normal"
          className="absolute bottom-2.5 left-2.5"
          shape="pill"
          size="lg"
          variant="overlay"
        >
          {yourPhotoLabel}
        </Badge>
        <Badge
          casing="normal"
          className="absolute bottom-2.5 right-2.5"
          shape="pill"
          size="lg"
          variant="overlay"
        >
          {inFilmLabel}
        </Badge>
      </div>
      <Slider
        aria-label={dragLabel}
        className="mt-3 md:absolute md:inset-x-0 md:top-0 md:mt-0 md:aspect-[4/5]"
        controlClassName="md:h-full md:cursor-ew-resize"
        indicatorClassName="md:bg-transparent"
        onValueChange={([next]) => setSplit(next ?? START)}
        thumbClassName="size-6 border-2 border-primary-foreground bg-primary shadow-lg md:size-11"
        trackClassName="md:bg-transparent"
        value={[split]}
      />
    </figure>
  );
}
