import PublicShell from '@ui/shell/PublicShell';
import LandingTopbar from '@web-components/shell/topbars/LandingTopbar';
import type { ReactNode } from 'react';
import type { ChristmasSurface } from './christmas-attribution';
import ChristmasDiscoverLink from './christmas-discover-link';

export interface ChristmasPageFrameProps {
  children: ReactNode;
  /** The "Discover Genfeed" label for the top bar button (English pages only). */
  discoverLabel: string;
  /** English pages bring their own slim top bar; translated ones sit in the language layout's. */
  isStandalone: boolean;
  surface: Extract<ChristmasSurface, 'photos' | 'thanks'>;
}

/**
 * The slim top bar around the thank-you and photos pages: the logo, which
 * leads back to the Christmas page so a buyer stays in the Christmas loop, and
 * the one way out to Genfeed. Both line up with the page's own column.
 */
export default function ChristmasPageFrame({
  children,
  discoverLabel,
  isStandalone,
  surface,
}: ChristmasPageFrameProps): React.ReactElement {
  if (!isStandalone) {
    return <>{children}</>;
  }

  return (
    <PublicShell
      topbar={
        <LandingTopbar
          contentClassName="mx-auto max-w-2xl"
          logoHref="/christmas"
          primaryAction={
            <ChristmasDiscoverLink
              className="h-11 px-2 text-xs tracking-label sm:px-5 sm:text-sm"
              surface={surface}
            >
              {discoverLabel}
            </ChristmasDiscoverLink>
          }
        />
      }
    >
      {children}
    </PublicShell>
  );
}
