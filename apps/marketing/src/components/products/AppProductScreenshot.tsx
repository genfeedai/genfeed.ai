import { WindowFrame } from '@ui/primitives/window-frame';
import Image from 'next/image';

interface AppProductScreenshotProps {
  alt: string;
  isPriority?: boolean;
  isWide?: boolean;
  src: string;
}

const FILE_EXTENSION_PATTERN = /\.[^.]+$/;

/** https://cdn.genfeed.ai/assets/site/products/agent.webp -> `app.genfeed.ai / agent`. */
function getWindowLabel(src: string): string {
  const fileName = src.split('/').pop() ?? '';
  const route = fileName.replace(FILE_EXTENSION_PATTERN, '');

  return route ? `app.genfeed.ai / ${route}` : 'app.genfeed.ai';
}

/**
 * A real capture of the app page, never a hand-built mock. The window chrome
 * is the only frame: the pixels are the product.
 */
export default function AppProductScreenshot({
  alt,
  isPriority = false,
  isWide = false,
  src,
}: AppProductScreenshotProps): React.ReactElement {
  return (
    <WindowFrame
      className={isWide ? 'hidden w-full sm:block' : 'w-full max-w-[760px]'}
      isMonument={isWide}
      label={getWindowLabel(src)}
    >
      <Image
        alt={alt}
        className="h-auto w-full outline-media"
        height={900}
        priority={isPriority}
        sizes={
          isWide
            ? '(max-width: 1280px) 100vw, 1232px'
            : '(max-width: 1024px) 100vw, 760px'
        }
        src={src}
        width={1440}
      />
    </WindowFrame>
  );
}
