import PublicShell from '@ui/shell/PublicShell';
import LandingTopbar from '@web-components/shell/topbars/LandingTopbar';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { localizedPath } from '@website-src/i18n/locale-pages';
import type { ReactNode } from 'react';

export interface ChristmasPageShellProps {
  children: ReactNode;
  /** Lead to the free poster from the top bar, inside the locale layout too. */
  filmEntry?: boolean;
  /**
   * English pages bring their own slim top bar. A translated page sits
   * inside the language layout, which already has the site's.
   */
  isStandalone: boolean;
  /** The language of the page, so the logo keeps the visitor in it. */
  locale: MarketingLocale;
  /** The top bar action, or null during the questionnaire. */
  primaryAction: ReactNode;
}

/**
 * A Christmas page: marked `data-christmas-page`, which turns the site's black
 * palette into ivory, red and evergreen, and given the slim top bar when it
 * stands alone.
 */
export default function ChristmasPageShell({
  children,
  filmEntry = false,
  isStandalone,
  locale,
  primaryAction,
}: ChristmasPageShellProps): React.ReactElement {
  const page = <div data-christmas-page>{children}</div>;
  const topbar = (
    <LandingTopbar
      hideActionWhileVisible="[data-landing-hero-cta]"
      keepMobileAction={filmEntry}
      isTransparentAtTop
      logoHref={localizedPath('/christmas', locale)}
      primaryAction={primaryAction}
    />
  );
  if (!isStandalone) {
    return (
      <>
        {filmEntry && <div data-film-header>{topbar}</div>}
        {page}
      </>
    );
  }
  return (
    <PublicShell mainClassName="pt-0" topbar={topbar}>
      {page}
    </PublicShell>
  );
}
