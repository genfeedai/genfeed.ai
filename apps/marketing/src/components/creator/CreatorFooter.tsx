import type { CreatorFooterProps } from '@props/content/creator.props';
import ProfileSignupCta from '@web-components/profile/ProfileSignupCta';
import Link from 'next/link';

const FOOTER_LINKS = [
  { href: '/pricing', label: 'Pricing' },
  { href: 'https://docs.genfeed.ai', label: 'Docs' },
  { href: '/terms', label: 'Terms' },
  { href: '/privacy', label: 'Privacy' },
] as const;

/**
 * One line under a creator's page. It keeps the page from being a crawl dead
 * end without carrying the whole site's footer, and holds the secondary
 * Join Genfeed action: the creator's own page comes first.
 */
export default function CreatorFooter({
  handle,
  referralCode = null,
}: CreatorFooterProps): React.ReactElement {
  return (
    <footer className="relative z-20 mt-auto border-t border-foreground/10">
      <nav
        aria-label="Genfeed"
        className="mx-auto flex w-full max-w-7xl flex-col gap-4 px-4 py-5 text-xs text-foreground/60 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-6 sm:gap-y-2 lg:px-6"
      >
        <span>Made with Genfeed</span>
        <div className="flex flex-wrap gap-x-5 sm:contents">
          {FOOTER_LINKS.map((link) => (
            <Link
              className="inline-flex min-h-11 items-center transition-colors hover:text-foreground sm:min-h-0"
              href={link.href}
              key={link.href}
            >
              {link.label}
            </Link>
          ))}
        </div>
        <span className="w-full sm:ml-auto sm:w-auto">
          <ProfileSignupCta
            className="w-full justify-center sm:w-auto"
            handle={handle}
            label="Join Genfeed"
            referralCode={referralCode}
          />
        </span>
      </nav>
    </footer>
  );
}
