import { cn } from '@genfeedai/helpers';
import type { CreatorFrameProps } from '@props/content/creator.props';
import { BrandBanner } from '@ui/primitives/brand-banner';

/**
 * The creator pages' frame: one centered column, with the banner as the page's
 * backdrop. It runs full width behind the header and fades into the page, so
 * the content is never squeezed under a thin strip.
 */
export default function CreatorFrame({
  bannerAlt,
  bannerUrl,
  children,
}: CreatorFrameProps): React.ReactElement {
  return (
    <div className="relative">
      {bannerUrl ? (
        <div className="absolute inset-x-0 top-0 h-[420px] sm:h-[520px]">
          <BrandBanner
            alt={bannerAlt}
            className="aspect-auto h-full"
            isPriority
            sizes="100vw"
            src={bannerUrl}
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-b from-background/10 via-background/40 to-background"
          />
        </div>
      ) : null}
      <div
        className={cn(
          'relative mx-auto w-full max-w-[640px] space-y-6 px-4 pb-16',
          bannerUrl ? 'pt-28 sm:pt-52' : 'pt-6',
        )}
      >
        {children}
      </div>
    </div>
  );
}
