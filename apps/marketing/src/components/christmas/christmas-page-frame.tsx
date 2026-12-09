import PublicShell from '@ui/shell/PublicShell';
import LandingTopbar from '@web-components/shell/topbars/LandingTopbar';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import type { ReactNode } from 'react';
import { discoverGenfeedUrl } from './christmas-attribution';

export interface ChristmasPageFrameProps {
  children: ReactNode;
  copy: ChristmasCopy;
  /** English pages bring their own slim top bar; translated ones sit in the language layout's. */
  isStandalone: boolean;
  surface: 'photos' | 'thanks';
}

/** The slim top bar around the thank-you and photos pages: logo, and a way into Genfeed. */
export default function ChristmasPageFrame({
  children,
  copy,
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
          ctaHref={discoverGenfeedUrl(surface)}
          ctaLabel={copy.photos.discoverCta}
        />
      }
    >
      {children}
    </PublicShell>
  );
}
