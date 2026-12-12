import { getStandaloneRelatedLinks } from '@data/related-links.data';
import { CardPadding } from '@genfeedai/contracts';
import { EnvironmentService } from '@services/core/environment.service';
import Card from '@ui/card/Card';
import CardIcon from '@ui/card/icon/CardIcon';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@ui/primitives/accordion';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import ButtonRequestAccess from '@web-components/buttons/request-access/button-request-access/ButtonRequestAccess';
import RelatedLinks from '@web-components/content/RelatedLinks';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import {
  type FaqCategorySlug,
  getFaqCategories,
  getFaqPageCopy,
} from '@website-src/i18n/copy/faq';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import {
  BookOpen,
  Box,
  CreditCard,
  Mail,
  MessageSquare,
  Settings,
  Sparkles,
} from 'lucide-react';
import type { ReactNode } from 'react';

const CATEGORY_ICONS: Record<FaqCategorySlug, ReactNode> = {
  'content-creation': <Sparkles className="size-5" />,
  'features-&-access': <Box className="size-5" />,
  general: <BookOpen className="size-5" />,
  pricing: <CreditCard className="size-5" />,
  technical: <Settings className="size-5" />,
};

interface FAQContentProps {
  locale?: MarketingLocale;
}

export default function FAQContent({
  locale = DEFAULT_MARKETING_LOCALE,
}: FAQContentProps) {
  const copy = getFaqPageCopy(locale);
  const faqs = getFaqCategories(locale);
  const isTranslated = locale !== DEFAULT_MARKETING_LOCALE;
  // The English page keeps the button's own label, which follows the launch state.
  const accessLabel = isTranslated
    ? EnvironmentService.isPreLaunch
      ? copy.bookCall
      : copy.getStarted
    : undefined;
  const relatedLinks = isTranslated
    ? copy.related
    : getStandaloneRelatedLinks('/faq');

  return (
    <MarketingEntrance sections={false}>
      <PageLayout
        compact
        locale={locale}
        title={copy.title}
        description={copy.description}
      >
        <section className="max-w-4xl mx-auto pb-8">
          <div className="gsap-grid grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-12">
            <div className="space-y-12">
              <div className="gsap-hero">
                <Heading as="h2" className="mb-4" size="section">
                  {copy.heading}
                </Heading>
                <Text as="p" color="muted" size="lg">
                  {copy.subheading}
                </Text>
              </div>

              {faqs.map((category) => (
                <div
                  key={category.slug}
                  id={category.slug}
                  // Focusable (not tabbable) so a "Jump to" link also moves
                  // keyboard focus here; the margin clears the fixed topbar.
                  tabIndex={-1}
                  className="gsap-card scroll-mt-28 focus:outline-none"
                >
                  <div className="flex items-center gap-3 mb-6">
                    <div className="p-2 bg-primary/10 text-primary">
                      {CATEGORY_ICONS[category.slug]}
                    </div>
                    <Heading as="h2" size="2xl">
                      {category.name}
                    </Heading>
                  </div>

                  <Accordion type="single" collapsible className="space-y-3">
                    {category.questions.map((item) => (
                      <AccordionItem
                        key={item.question}
                        value={item.question}
                        className="bg-gray-100 border border-border px-2 data-[state=open]:bg-gray-100"
                      >
                        <AccordionTrigger className="p-4 text-base font-medium hover:no-underline text-left">
                          {item.question}
                        </AccordionTrigger>
                        <AccordionContent
                          forceMount
                          className="px-4 pb-4 text-muted-foreground leading-relaxed"
                        >
                          {item.answer}
                        </AccordionContent>
                      </AccordionItem>
                    ))}
                  </Accordion>
                </div>
              ))}
            </div>

            <div className="hidden lg:block">
              <div className="sticky top-24 space-y-6">
                <Card padding={CardPadding.XL}>
                  <Heading
                    as="h3"
                    className="mb-4 uppercase tracking-label text-muted-foreground"
                    size="sm"
                  >
                    {copy.jumpTo}
                  </Heading>
                  <nav className="space-y-1">
                    {faqs.map((category) => (
                      // Plain fragment links: the page stays server-rendered and
                      // the jump works before any JavaScript loads.
                      <a
                        key={category.slug}
                        href={`#${category.slug}`}
                        className="flex items-center gap-3 w-full px-3 py-2.5 text-left text-sm text-muted-foreground hover:text-foreground hover:bg-gray-100 transition-colors"
                      >
                        {CATEGORY_ICONS[category.slug]}
                        <span>{category.name}</span>
                        <span className="ml-auto text-xs opacity-50">
                          {category.questions.length}
                        </span>
                      </a>
                    ))}
                  </nav>
                </Card>

                {/* Contact card */}
                <Card padding={CardPadding.XL}>
                  <div className="flex items-center gap-3 mb-4">
                    <CardIcon
                      tone="neutral"
                      size="lg"
                      isBordered
                      icon={
                        <MessageSquare className="size-5 text-foreground" />
                      }
                    />
                    <Heading as="h3" size="lg">
                      {copy.stillHaveQuestions}
                    </Heading>
                  </div>
                  <Text as="p" className="mb-5" color="muted" size="sm">
                    {copy.signUpDesktop}
                  </Text>
                  <ButtonRequestAccess label={accessLabel} />
                </Card>

                {/* Quick contact */}
                <Card padding={CardPadding.XL}>
                  <Heading
                    as="h3"
                    className="mb-4 uppercase tracking-label text-muted-foreground"
                    size="sm"
                  >
                    {copy.contactUs}
                  </Heading>
                  <a
                    href="mailto:hello@genfeed.ai"
                    className="flex items-center gap-3 text-sm text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <Mail className="size-5" />
                    hello@genfeed.ai
                  </a>
                </Card>
              </div>
            </div>
          </div>
        </section>

        {/* Mobile CTA - only visible on mobile */}
        <section className="lg:hidden w-full pb-20 px-8">
          <Card isCentered padding={CardPadding.XL}>
            <div className="flex items-center justify-center gap-3 mb-4">
              <CardIcon
                tone="neutral"
                size="lg"
                isBordered
                icon={<MessageSquare className="size-5 text-foreground" />}
              />
              <Heading as="h3" size="lg">
                {copy.stillHaveQuestions}
              </Heading>
            </div>
            <Text as="p" className="mb-5" color="muted" size="sm">
              {copy.signUpMobile}
            </Text>
            <ButtonRequestAccess label={accessLabel} />
          </Card>
        </section>
        <RelatedLinks links={relatedLinks} title={copy.keepExploring} />
      </PageLayout>
    </MarketingEntrance>
  );
}
