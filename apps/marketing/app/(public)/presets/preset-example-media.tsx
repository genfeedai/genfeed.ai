import type { PresetExample } from '@genfeedai/contracts/interfaces/elements/preset-example.interface';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import { Play } from 'lucide-react';
import Image from 'next/image';

/** `9:16` as a CSS `aspect-ratio` value. */
export function cssAspectRatio(aspectRatio: string): string {
  return aspectRatio.replace(':', ' / ');
}

const PICTURE_WIDTH = 720;

function pictureHeight(aspectRatio: string): number {
  const [width, height] = aspectRatio.split(':').map(Number);
  return Math.round((PICTURE_WIDTH * (height || 1)) / (width || 1));
}

/**
 * One real run of a preset: a clip with its poster, or a picture. A photo edit
 * shows the picture it started from beside the result.
 */
export default function PresetExampleMedia({
  example,
  isPriority = false,
}: {
  example: PresetExample;
  isPriority?: boolean;
}): React.ReactElement {
  const style = { aspectRatio: cssAspectRatio(example.aspectRatio) };

  if (example.mediaType === 'video') {
    return (
      <VideoPlayer
        ariaLabel={example.alt}
        src={example.url}
        mediaProps={{
          poster: example.posterUrl,
          style,
          preload: 'none',
          loop: true,
          muted: true,
        }}
        className="h-auto"
        mediaClassName="h-auto bg-card object-cover"
      />
    );
  }

  const picture = (url: string, alt: string) => (
    <Image
      alt={alt}
      className="w-full bg-card object-cover"
      height={pictureHeight(example.aspectRatio)}
      priority={isPriority}
      src={url}
      style={style}
      unoptimized
      width={PICTURE_WIDTH}
    />
  );

  if (example.sourceUrl) {
    return (
      <div className="grid grid-cols-2 divide-x divide-border">
        <figure>
          {picture(example.sourceUrl, 'The photo before the preset')}
          <figcaption className="bg-card px-3 py-2 text-xs text-muted-foreground">
            Before
          </figcaption>
        </figure>
        <figure>
          {picture(example.url, example.alt)}
          <figcaption className="bg-card px-3 py-2 text-xs text-muted-foreground">
            After
          </figcaption>
        </figure>
      </div>
    );
  }

  return picture(example.url, example.alt);
}

/** The still that stands in for an example on a card: a clip's poster, or the picture. */
export function PresetCardPicture({
  coverUrl,
  example,
  label,
}: {
  /** Catalog card cover fallback when a video example has no poster image yet. */
  coverUrl?: string;
  example: PresetExample;
  label: string;
}): React.ReactElement {
  const isVideo = example.mediaType === 'video';
  const imageSrc = isVideo ? (example.posterUrl ?? coverUrl) : example.url;

  return (
    <div className="relative aspect-[4/5] overflow-hidden bg-card">
      {imageSrc ? (
        <Image
          alt={`${label} example: ${example.alt}`}
          className="absolute inset-0 size-full object-cover"
          height={900}
          src={imageSrc}
          unoptimized
          width={720}
        />
      ) : null}
      {isVideo ? (
        <span
          aria-hidden="true"
          className="absolute left-1/2 top-1/2 flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-background/70 text-foreground backdrop-blur-sm"
        >
          <Play className="size-4 fill-current" />
        </span>
      ) : null}
    </div>
  );
}
