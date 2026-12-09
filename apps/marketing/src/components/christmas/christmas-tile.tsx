import { cn } from '@genfeedai/helpers';
import { Badge } from '@ui/primitives/badge';
import Image from 'next/image';

/**
 * The look artwork until approved example photos are on the CDN: a colour
 * field per look, soft snow and a portrait silhouette. A look the page does not
 * know falls back to the first field.
 */
const LOOK_BACKGROUNDS: Readonly<Record<string, string>> = {
  'christmas-card':
    'linear-gradient(160deg,#6e0b1a,#c8102e 55%,#e9b949)' /* design-system-allow-content-color -- look preview artwork */,
  'christmas-fireside':
    'radial-gradient(circle at 75% 85%,#ffb347 0,rgba(255,179,71,0) 45%),linear-gradient(180deg,#2b1408,#5a2a12)' /* design-system-allow-content-color -- look preview artwork */,
  'christmas-santa-hat-selfie':
    'linear-gradient(180deg,#d9232f,#8c0b20)' /* design-system-allow-content-color -- look preview artwork */,
  'christmas-snow-globe':
    'radial-gradient(circle at 50% 40%,#e3f1ff,#4a7fb5 75%)' /* design-system-allow-content-color -- look preview artwork */,
  'christmas-ugly-sweater':
    'linear-gradient(135deg,#1f6b3a,#c8102e)' /* design-system-allow-content-color -- look preview artwork */,
  'christmas-winter-walk':
    'linear-gradient(180deg,#0f2740,#6ea0cf)' /* design-system-allow-content-color -- look preview artwork */,
};

const FALLBACK_BACKGROUND =
  'linear-gradient(160deg,#1f1f1f,#3a3a3a)' /* design-system-allow-content-color -- look preview artwork */;

const SNOW_DOTS =
  'radial-gradient(#fff 1.2px,transparent 1.8px)' /* design-system-allow-content-color -- snow on look artwork */;

export interface ChristmasTileProps {
  caption?: string;
  className?: string;
  /** Example photo from the CDN; the colour field shows without it. */
  coverUrl?: string;
  /** Ties the tile to its look so each one keeps its own colours. */
  lookKey?: string;
}

/** A 4:5 tile for a look, or the visitor's own photo slot when no look is given. */
export default function ChristmasTile({
  caption,
  className,
  coverUrl,
  lookKey,
}: ChristmasTileProps): React.ReactElement {
  const background =
    (lookKey ? LOOK_BACKGROUNDS[lookKey] : undefined) ?? FALLBACK_BACKGROUND;

  return (
    <div
      aria-hidden={caption ? undefined : true}
      className={cn(
        'relative aspect-[4/5] overflow-hidden rounded-xl',
        className,
      )}
      style={{ background }}
    >
      <div
        className="absolute inset-0 opacity-30"
        style={{ backgroundImage: SNOW_DOTS, backgroundSize: '22px 22px' }}
      />
      {coverUrl ? (
        <Image
          alt=""
          className="object-cover"
          fill
          sizes="(max-width: 768px) 50vw, 25vw"
          src={coverUrl}
        />
      ) : (
        <svg
          aria-hidden="true"
          className="absolute inset-0 size-full"
          preserveAspectRatio="xMidYMax meet"
          viewBox="0 0 100 125"
        >
          <circle cx="50" cy="52" fill="rgba(0,0,0,.55)" r="17" />
          <path
            d="M14 125c0-26 15-42 36-42s36 16 36 42z"
            fill="rgba(0,0,0,.55)"
          />
        </svg>
      )}
      {caption ? (
        <Badge
          casing="normal"
          className="absolute bottom-2.5 left-2.5"
          shape="pill"
          size="lg"
          variant="overlay"
        >
          {caption}
        </Badge>
      ) : null}
    </div>
  );
}
