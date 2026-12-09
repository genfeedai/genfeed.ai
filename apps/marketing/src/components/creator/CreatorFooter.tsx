import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { normalizeSignupReferralCode } from '@genfeedai/helpers';
import type { CreatorFooterProps } from '@props/content/creator.props';
import { buttonVariants } from '@ui/primitives/button.variants';
import TopbarLogo from '@ui/topbars/logo/TopbarLogo';
import { Text } from '@ui/typography/text';
import { getProfileSignupHref } from '@web-components/profile/profile-signup-href';
import Link from 'next/link';
import PrivacyChoicesButton from '../footers/PrivacyChoicesButton';

// Every link the footer had before, plus Privacy choices (only on the hosted
// cloud, where there is a consent banner), in the site footer's type and
// colours.
const FOOTER_LINKS = [
  { href: '/pricing', label: 'Pricing' },
  { href: 'https://docs.genfeed.ai', label: 'Docs' },
  { href: '/terms', label: 'Terms' },
  { href: '/privacy', label: 'Privacy' },
] as const;

const LINK_CLASS =
  'inline-flex min-h-11 items-center transition-colors hover:text-foreground sm:min-h-0';

/**
 * Centred under a creator's page: the small Genfeed logo to the website in
 * line with the footer links, a "Create your account" link to sign-up, and the
 * copyright line. The logo and the sign-up carry the creator's referral code,
 * so a visitor who signs up from here is credited to them.
 */
export default function CreatorFooter({
  referralCode = null,
}: CreatorFooterProps): React.ReactElement {
  const code = normalizeSignupReferralCode(referralCode);

  return (
    <footer className="relative z-20 mt-auto border-t border-border bg-background text-muted-foreground">
      <nav
        aria-label="Genfeed"
        className="mx-auto flex w-full max-w-7xl flex-col items-center gap-5 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-8 text-center text-xs lg:px-6"
      >
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-1">
          <TopbarLogo
            logoHref={code ? `/?ref=${encodeURIComponent(code)}` : '/'}
            size="compact"
          />
          {FOOTER_LINKS.map((link) => (
            <Link className={LINK_CLASS} href={link.href} key={link.href}>
              {link.label}
            </Link>
          ))}
          <PrivacyChoicesButton className={LINK_CLASS} />
        </div>
        <a
          className={buttonVariants({
            size: ButtonSize.SM,
            variant: ButtonVariant.SECONDARY,
          })}
          href={getProfileSignupHref(referralCode)}
        >
          Create your account
        </a>
        <Text as="p" color="muted" size="xs">
          &copy; {new Date().getFullYear()} GENFEED.AI. ALL RIGHTS RESERVED.
        </Text>
      </nav>
    </footer>
  );
}
