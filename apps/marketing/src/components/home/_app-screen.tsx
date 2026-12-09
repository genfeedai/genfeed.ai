import type { HomeAppScreen } from '@props/website/home.props';
import { WindowFrame } from '@ui/primitives/window-frame';
import Image from 'next/image';

interface HomeAppScreenFigureProps {
  className?: string;
  screen: HomeAppScreen;
}

const FILE_EXTENSION_PATTERN = /\.[^.]+$/;
const THEME_SUFFIX_PATTERN = /-(?:dark|light)$/;

/**
 * `.../app/post-draft-dark.webp` -> `app.genfeed.ai / posts`: the app route the
 * capture was taken on, not the file's own name.
 */
function getWindowLabel(src: string): string {
  const fileName = src.split('/').pop() ?? '';
  const [section = ''] = fileName
    .replace(FILE_EXTENSION_PATTERN, '')
    .replace(THEME_SUFFIX_PATTERN, '')
    .split('-');

  if (!section) {
    return 'app.genfeed.ai';
  }

  const route = section.endsWith('s') ? section : `${section}s`;

  return `app.genfeed.ai / ${route}`;
}

/**
 * A real screenshot of the app in a window frame, with its caption. It sits
 * below the fold, so it loads lazily (next/image default, never `priority`) and
 * reserves its box from the file's real size, so it cannot move the page or
 * become the largest paint. The CDN file is already a WebP, so it is served as
 * it is.
 */
export default function HomeAppScreenFigure({
  className,
  screen,
}: HomeAppScreenFigureProps): React.ReactElement {
  return (
    <WindowFrame
      caption={screen.caption}
      className={className}
      data-reveal="up"
      label={getWindowLabel(screen.src)}
    >
      <Image
        alt={screen.alt}
        className="h-auto w-full outline-media"
        height={screen.height}
        sizes="(min-width: 1024px) 50vw, 100vw"
        src={screen.src}
        unoptimized
        width={screen.width}
      />
    </WindowFrame>
  );
}
