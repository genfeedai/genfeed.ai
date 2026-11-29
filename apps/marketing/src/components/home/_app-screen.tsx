import type { HomeAppScreen } from '@props/website/home.props';
import Image from 'next/image';

interface HomeAppScreenFigureProps {
  className?: string;
  screen: HomeAppScreen;
}

/**
 * A real screenshot of the app with its caption. It sits below the fold, so it
 * loads lazily (next/image default, never `priority`) and reserves its box from
 * the file's real size, so it cannot move the page or become the largest paint.
 * The CDN file is already a WebP, so it is served as it is.
 */
export default function HomeAppScreenFigure({
  className,
  screen,
}: HomeAppScreenFigureProps): React.ReactElement {
  return (
    <figure className={className} data-reveal="up">
      <Image
        alt={screen.alt}
        className="h-auto w-full border border-foreground/10"
        height={screen.height}
        sizes="(min-width: 1024px) 50vw, 100vw"
        src={screen.src}
        unoptimized
        width={screen.width}
      />
      <figcaption className="mt-3 text-sm text-foreground/70">
        {screen.caption}
      </figcaption>
    </figure>
  );
}
