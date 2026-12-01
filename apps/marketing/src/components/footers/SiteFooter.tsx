import { GENFEED_BRAND_HANDLE } from '@genfeedai/contracts/constants';
import type { IconComponent } from '@genfeedai/contracts/types/icon';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import {
  DiscordIcon,
  InstagramIcon,
  TiktokIcon,
  XTwitterIcon,
  YoutubeIcon,
} from '@genfeedai/helpers/ui/icons/brands';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import NewsletterSubscribeForm from '@web-components/newsletter/NewsletterSubscribeForm';
import { getChromeCopy } from '@website-src/i18n/copy/chrome';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/locale-pages';
import { Mail } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import PrivacyChoicesButton from './PrivacyChoicesButton';

interface FooterLink {
  href: string;
  label: string;
  external?: boolean;
}

interface FooterSection {
  title: string;
  links: FooterLink[];
}

interface SocialLink {
  href: string;
  icon: IconComponent;
  label: string;
}

type FooterVariant = 'default';

interface SiteFooterProps {
  sections: FooterSection[];
  socialLinks?: SocialLink[];
  showNewsletter?: boolean;
  brandTagline?: string;
  /** Footer background variant */
  variant?: FooterVariant;
  /** Bottom-bar sitemap directory link label */
  sitemapLabel?: string;
  /** Language of the words the footer itself adds around its sections. */
  locale?: MarketingLocale;
}

const DEFAULT_SOCIAL_LINKS: SocialLink[] = [
  {
    href: EnvironmentService.social.youtube,
    icon: YoutubeIcon,
    label: 'YouTube',
  },
  { href: EnvironmentService.social.twitter, icon: XTwitterIcon, label: 'X' },
  {
    href: EnvironmentService.social.discord,
    icon: DiscordIcon,
    label: 'Discord',
  },
  {
    href: EnvironmentService.social.instagram,
    icon: InstagramIcon,
    label: 'Instagram',
  },
  {
    href: EnvironmentService.social.tiktok,
    icon: TiktokIcon,
    label: 'TikTok',
  },
];

const LEGAL_LINK_CLASS =
  'flex min-h-10 items-center transition-colors hover:text-foreground md:inline md:min-h-0';

const VARIANT_CLASSES: Record<FooterVariant, string> = {
  default: 'border-t border-border bg-background text-foreground',
};

export default function SiteFooter({
  sections,
  socialLinks = DEFAULT_SOCIAL_LINKS,
  showNewsletter = false,
  brandTagline,
  variant = 'default',
  sitemapLabel,
  locale = DEFAULT_MARKETING_LOCALE,
}: SiteFooterProps): React.ReactElement {
  const copy = getChromeCopy(locale).footer;

  return (
    <footer className={cn(VARIANT_CLASSES[variant], 'relative z-20 pt-14')}>
      <div className="container mx-auto px-6">
        <div className="mb-14 grid grid-cols-1 gap-12 lg:grid-cols-[minmax(220px,0.8fr)_minmax(0,2.2fr)]">
          <div>
            {/*
              The mark is square. Declaring 120x20 described a wordmark that is
              not what `logoURL` serves, so `w-auto` resolved to 20 and Next
              reported an image whose rendered ratio contradicts its own props.
            */}
            <Image
              alt="Genfeed"
              className="mb-6 size-5 object-contain dark:invert"
              height={20}
              src={EnvironmentService.logoURL}
              width={20}
            />

            <p className="mb-8 max-w-sm text-sm font-medium leading-6 text-muted-foreground">
              {brandTagline ?? copy.tagline}
            </p>

            <div className="flex gap-1">
              {socialLinks.map((social) => (
                <Link
                  key={social.label}
                  href={social.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                  aria-label={social.label}
                >
                  <div className="flex size-11 items-center justify-center rounded-md text-muted-foreground transition-colors group-hover:bg-foreground/5 group-hover:text-foreground">
                    <social.icon className="size-4" />
                  </div>
                </Link>
              ))}
            </div>
          </div>

          {/*
            Navigation + Newsletter. Phones get one stacked column: two columns
            squeezed long labels into wraps and made each row a narrow target.
            Below `sm` every link is a 40px row so a thumb can hit it.
          */}
          <div className="grid grid-cols-1 gap-x-8 gap-y-8 sm:grid-cols-3 sm:gap-y-10 lg:grid-cols-5">
            {sections.map((section) => (
              <div key={section.title}>
                <h3 className="mb-2 text-xs font-semibold text-foreground sm:mb-4">
                  {section.title}
                </h3>
                <ul className="text-sm text-muted-foreground sm:space-y-3">
                  {section.links.map((link) => (
                    <li key={link.href}>
                      <Link
                        href={localizeHref(link.href, locale)}
                        {...(link.external && {
                          rel: 'noopener noreferrer',
                          target: '_blank',
                        })}
                        className="flex min-h-10 items-center transition-colors hover:text-foreground sm:inline sm:min-h-0"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}

            {showNewsletter && (
              <div>
                <h3 className="mb-4 flex items-center gap-2 text-xs font-semibold text-foreground">
                  <Mail className="size-4" />
                  {copy.newsletter}
                </h3>
                <NewsletterSubscribeForm
                  brandHandle={GENFEED_BRAND_HANDLE}
                  description={copy.newsletterDescription}
                  isStacked
                  source="footer"
                />
                <Link
                  href={localizeHref('/newsletter', locale)}
                  className="mt-3 inline-flex text-sm text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground"
                >
                  {copy.pastIssues}
                </Link>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Bar — on phones the legal links stack above the copyright */}
        <div className="flex flex-col-reverse items-start gap-4 border-t border-border py-6 text-xs text-muted-foreground md:flex-row md:items-center md:justify-between">
          <p>
            &copy; {new Date().getFullYear()} GENFEED.AI. {copy.copyright}
          </p>

          <div className="flex flex-col md:flex-row md:gap-6">
            <Link
              href={localizeHref('/terms', locale)}
              className={LEGAL_LINK_CLASS}
            >
              {copy.terms}
            </Link>

            <Link
              href={localizeHref('/privacy', locale)}
              className={LEGAL_LINK_CLASS}
            >
              {copy.privacy}
            </Link>

            <PrivacyChoicesButton className={LEGAL_LINK_CLASS} />

            <Link
              href={localizeHref('/sitemap', locale)}
              className={LEGAL_LINK_CLASS}
            >
              {sitemapLabel ?? copy.sitemap}
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}

export type { FooterSection, FooterVariant, SiteFooterProps, SocialLink };
