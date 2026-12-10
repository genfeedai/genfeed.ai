import PublicShell from '@ui/shell/PublicShell';
import LandingTopbar from '@web-components/shell/topbars/LandingTopbar';
import type { ReactNode } from 'react';

export interface ChristmasPageFrameProps {
  children: ReactNode;
  /** English pages bring their own slim top bar; translated ones sit in the language layout's. */
  isStandalone: boolean;
}

/**
 * The slim top bar around the thank-you and photos pages: only the logo, and
 * it leads back to the Christmas page so a buyer stays in the Christmas loop.
 * The one way out to Genfeed is the quiet line in the footer.
 */
export default function ChristmasPageFrame({
  children,
  isStandalone,
}: ChristmasPageFrameProps): React.ReactElement {
  if (!isStandalone) {
    return <>{children}</>;
  }

  return (
    <PublicShell topbar={<LandingTopbar logoHref="/christmas" />}>
      {children}
    </PublicShell>
  );
}
