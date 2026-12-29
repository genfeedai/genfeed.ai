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
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import ConnectAgentLink from '@web-components/buttons/connect-agent/ConnectAgentLink';
import NewsletterSubscribeForm from '@web-components/newsletter/NewsletterSubscribeForm';
import { getChromeCopy } from '@website-src/i18n/copy/chrome';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/locale-pages';
import Image from 'next/image';
import Link from 'next/link';
import PrivacyChoicesButton from './PrivacyChoicesButton';

interface FooterLink {
  href: string;
  label: string;
  external?: boolean;
  /** Opens the agent connect dialog in place; `href` serves new tabs and crawlers. */
  opensAgentConnect?: boolean;
  reloadDocument?: boolean;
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

            <Text
              as="p"
              className="mb-8 max-w-sm leading-6"
              color="muted"
              size="sm"
              weight="medium"
            >
              {brandTagline ?? copy.tagline}
            </Text>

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
                  <div className="flex size-11 items-center justify-center rounded-md text-muted-foreground transition-colors group-hover:bg-hover group-hover:text-foreground">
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
                <Heading as="h3" className="mb-2 text-xs sm:mb-4" size="sm">
                  {section.title}
                </Heading>
                <ul className="text-sm text-muted-foreground sm:space-y-3">
                  {section.links.map((link) => {
                    const Destination = link.opensAgentConnect
                      ? ConnectAgentLink
                      : link.reloadDocument
                        ? 'a'
                        : Link;
                    return (
                      <li key={link.href}>
                        <Destination
                          href={localizeHref(link.href, locale)}
                          {...(link.external && {
                            rel: 'noopener noreferrer',
                            target: '_blank',
                          })}
                          className="flex min-h-10 items-center transition-colors hover:text-foreground sm:inline sm:min-h-0"
                        >
                          {link.label}
                        </Destination>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}

            {showNewsletter && (
              <div>
                <NewsletterSubscribeForm
                  brandHandle={GENFEED_BRAND_HANDLE}
                  description={copy.newsletterDescription}
                  isFooter
                  pastIssuesHref={localizeHref('/newsletter', locale)}
                  pastIssuesLabel={copy.pastIssues}
                  source="footer"
                  title={copy.newsletter}
                />
              </div>
            )}
          </div>
        </div>

        {/* Bottom Bar — on phones the legal links stack above the copyright */}
        <div className="flex flex-col-reverse items-start gap-4 border-t border-border py-6 text-xs text-muted-foreground md:flex-row md:items-center md:justify-between">
          <Text as="p" color="muted" size="xs">
            &copy; {new Date().getFullYear()} GENFEED.AI. {copy.copyright}
          </Text>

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
