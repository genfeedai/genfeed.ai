import { getStandaloneRelatedLinks } from '@data/related-links.data';
import { EnvironmentService } from '@services/core/environment.service';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@ui/primitives/accordion';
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
                <h2 className="text-4xl font-semibold mb-4">{copy.heading}</h2>
                <p className="text-lg text-muted-foreground">
                  {copy.subheading}
                </p>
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
                    <h2 className="text-2xl font-semibold">{category.name}</h2>
                  </div>

                  <Accordion type="single" collapsible className="space-y-3">
                    {category.questions.map((item) => (
                      <AccordionItem
                        key={item.question}
                        value={item.question}
                        className="bg-foreground/5 border border-foreground/10 px-2 data-[state=open]:bg-foreground/5"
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
                <div className="gen-card-spotlight p-6">
                  <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-label mb-4">
                    {copy.jumpTo}
                  </h3>
                  <nav className="space-y-1">
                    {faqs.map((category) => (
                      // Plain fragment links: the page stays server-rendered and
                      // the jump works before any JavaScript loads.
                      <a
                        key={category.slug}
                        href={`#${category.slug}`}
                        className="flex items-center gap-3 w-full px-3 py-2.5 text-left text-sm text-muted-foreground hover:text-foreground hover:bg-foreground/10 transition-colors"
                      >
                        {CATEGORY_ICONS[category.slug]}
                        <span>{category.name}</span>
                        <span className="ml-auto text-xs opacity-50">
                          {category.questions.length}
                        </span>
                      </a>
                    ))}
                  </nav>
                </div>

                {/* Contact card */}
                <div className="bg-primary/10 border border-primary/20 p-6">
                  <div className="flex items-center gap-3 mb-4">
                    <div className="p-2 bg-primary/20 text-primary">
                      <MessageSquare className="size-5" />
                    </div>
                    <h3 className="font-semibold">{copy.stillHaveQuestions}</h3>
                  </div>
                  <p className="text-sm text-muted-foreground mb-5">
                    {copy.signUpDesktop}
                  </p>
                  <ButtonRequestAccess label={accessLabel} />
                </div>

                {/* Quick contact */}
                <div className="gen-card-spotlight p-6">
                  <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-label mb-4">
                    {copy.contactUs}
                  </h3>
                  <a
                    href="mailto:hello@genfeed.ai"
                    className="flex items-center gap-3 text-sm text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <Mail className="size-5" />
                    hello@genfeed.ai
                  </a>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Mobile CTA - only visible on mobile */}
        <section className="lg:hidden w-full pb-20 px-8">
          <div className="bg-primary/10 border border-primary/20 p-6 text-center">
            <div className="flex items-center justify-center gap-3 mb-4">
              <div className="p-2 bg-primary/20 text-primary">
                <MessageSquare className="size-5" />
              </div>
              <h3 className="font-semibold">{copy.stillHaveQuestions}</h3>
            </div>
            <p className="text-sm text-muted-foreground mb-5">
              {copy.signUpMobile}
            </p>
            <ButtonRequestAccess label={accessLabel} />
          </div>
        </section>
        <RelatedLinks links={relatedLinks} title={copy.keepExploring} />
      </PageLayout>
    </MarketingEntrance>
  );
}
