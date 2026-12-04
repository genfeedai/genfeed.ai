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
 *
 * On a phone it stacks: the label, the four links spread across one row with
 * thumb-sized targets, then Join Genfeed full width, clear of the home
 * indicator. From `sm` up it is the single line.
 */
export default function CreatorFooter({
  handle,
  referralCode = null,
}: CreatorFooterProps): React.ReactElement {
  return (
    <footer className="relative z-20 mt-auto border-t border-foreground/10">
      <nav
        aria-label="Genfeed"
        className="mx-auto flex w-full max-w-7xl flex-col gap-3 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5 text-xs text-foreground/50 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-6 sm:gap-y-2 sm:py-5 lg:px-6"
      >
        <span>Made with Genfeed</span>
        <div className="flex items-center justify-between sm:contents">
          {FOOTER_LINKS.map((link) => (
            <Link
              className="-mx-1 inline-flex min-h-11 items-center px-1 transition-colors hover:text-foreground sm:mx-0 sm:min-h-0 sm:px-0"
              href={link.href}
              key={link.href}
            >
              {link.label}
            </Link>
          ))}
        </div>
        <span className="flex sm:ml-auto">
          <ProfileSignupCta
            className="w-full sm:w-auto"
            handle={handle}
            label="Join Genfeed"
            referralCode={referralCode}
          />
        </span>
      </nav>
    </footer>
  );
}
