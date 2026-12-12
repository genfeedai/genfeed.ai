import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import Link from 'next/link';

export interface ChristmasLegalLinksProps {
  className?: string;
  copy: ChristmasCopy;
}

/** The footer links every Christmas page ends with: Privacy and Terms. */
export default function ChristmasLegalLinks({
  className = '',
  copy,
}: ChristmasLegalLinksProps): React.ReactElement {
  return (
    <nav
      className={`flex items-center gap-5 text-xs text-foreground/60 ${className}`}
    >
      <Link
        className="inline-flex min-h-11 items-center hover:text-foreground sm:min-h-0"
        href="/privacy"
      >
        {copy.footer.privacy}
      </Link>
      <Link
        className="inline-flex min-h-11 items-center hover:text-foreground sm:min-h-0"
        href="/terms"
      >
        {copy.footer.terms}
      </Link>
    </nav>
  );
}
