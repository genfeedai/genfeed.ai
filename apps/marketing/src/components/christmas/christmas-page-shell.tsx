import PublicShell from '@ui/shell/PublicShell';
import LandingTopbar from '@web-components/shell/topbars/LandingTopbar';
import type { ReactNode } from 'react';

export interface ChristmasPageShellProps {
  children: ReactNode;
  /**
   * English pages bring their own slim top bar. A translated page sits
   * inside the language layout, which already has the site's.
   */
  isStandalone: boolean;
  logoHref?: string;
  /** The top bar's button, hidden while the hero's own button is on screen. */
  primaryAction: ReactNode;
}

/**
 * A Christmas page: marked `data-christmas-page`, which turns the site's black
 * palette into ivory, red and evergreen, and given the slim top bar when it
 * stands alone.
 */
export default function ChristmasPageShell({
  children,
  isStandalone,
  logoHref,
  primaryAction,
}: ChristmasPageShellProps): React.ReactElement {
  const page = <div data-christmas-page>{children}</div>;
  if (!isStandalone) {
    return page;
  }
  return (
    <PublicShell
      mainClassName="pt-0"
      topbar={
        <LandingTopbar
          hideActionWhileVisible="[data-landing-hero-cta]"
          isTransparentAtTop
          logoHref={logoHref}
          primaryAction={primaryAction}
        />
      }
    >
      {page}
    </PublicShell>
  );
}
