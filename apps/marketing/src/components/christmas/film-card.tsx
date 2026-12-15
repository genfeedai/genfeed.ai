import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Avatar } from '@ui/primitives/avatar';
import { Text } from '@ui/typography/text';
import { ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';

export interface FilmCardProps {
  caption?: string;
  /** Someone's photo and the character drawn from it. */
  cast?: { character: string; photo: string };
  /** What fills the frame: a picture or the sample film. */
  children: ReactNode;
  /** The price stamp, in the event's colour. */
  stamp?: { className: string; label: string; price: string };
}

/** A film framed like a card on the mantelpiece, with its price stamp and a cast chip. */
export function FilmCard({ caption, cast, children, stamp }: FilmCardProps) {
  return (
    <div className="relative mx-auto w-full max-w-xl px-2 pt-4 sm:px-4 lg:max-w-none">
      <figure className="relative rotate-1 rounded-3xl border border-border bg-card p-3 shadow-lg md:p-4">
        <div className="relative aspect-[16/10] overflow-hidden rounded-2xl bg-muted">
          {children}
        </div>
        {caption && (
          <figcaption
            className={cn(
              'px-1 pt-3 text-end font-serif text-sm italic text-muted-foreground',
              cast && 'ps-28 md:ps-24',
            )}
          >
            {caption}
          </figcaption>
        )}
      </figure>
      {stamp && (
        <p
          className={cn(
            'absolute -top-1 end-0 flex size-20 rotate-[10deg] flex-col items-center justify-center rounded-full px-1 text-center leading-tight shadow-lg md:size-24',
            stamp.className,
          )}
        >
          <Text
            as="span"
            className="tracking-normal"
            color="inherit"
            size="xs"
            variant="eyebrow"
          >
            {stamp.label}
          </Text>
          <span className="text-base font-semibold tabular-nums md:text-lg">
            {stamp.price}
          </span>
        </p>
      )}
      {cast && (
        <div
          aria-hidden="true"
          className="absolute -bottom-4 start-0 flex -rotate-2 items-center gap-2 rounded-full border border-border bg-card p-1.5 pe-3 shadow-lg"
        >
          <Avatar size="lg" src={cast.photo} />
          <ArrowRight className="size-4 text-muted-foreground rtl:-scale-x-100" />
          <Avatar size="lg" src={cast.character} />
        </div>
      )}
    </div>
  );
}

/** A title with its last words set apart, as on a card. */
export function AccentTitle({
  accent,
  title,
}: {
  accent?: string;
  title: string;
}) {
  if (!accent || !title.endsWith(accent)) return title;
  return (
    <>
      {title.slice(0, -accent.length)}
      <em className="text-primary">{accent}</em>
    </>
  );
}
