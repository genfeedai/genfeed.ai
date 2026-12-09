import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@ui/primitives/accordion';
import { Button } from '@ui/primitives/button';
import { Heading } from '@ui/typography/heading';
import { getHomeCopy, getHomeFaqItems } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/marketing-locales';
import Link from 'next/link';

/** The questions a first visit ends on, answered from the same data as /faq. */
export default function HomeFaq({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}): React.ReactElement {
  const copy = getHomeCopy(locale);
  const items = getHomeFaqItems(locale);

  return (
    <section className="gen-section-spacing border-b border-border" id="faq">
      <div className="container mx-auto grid gap-10 px-6 lg:grid-cols-[minmax(0,0.6fr)_minmax(0,1fr)] lg:gap-20">
        <div className="flex flex-col items-start gap-5" data-reveal="up">
          <Heading as="h2" size="section">
            {copy.faq.title}
          </Heading>
          <Button
            asChild
            className="text-sm font-semibold underline"
            size={ButtonSize.INLINE}
            textTransform="none"
            variant={ButtonVariant.LINK}
            withWrapper={false}
          >
            <Link href={localizeHref('/faq', locale)}>{copy.faq.readAll}</Link>
          </Button>
        </div>

        <Accordion collapsible data-reveal="up" type="single">
          {items.map((item) => (
            <AccordionItem key={item.question} value={item.question}>
              <AccordionTrigger className="py-5 text-left text-base font-medium hover:no-underline">
                {item.question}
              </AccordionTrigger>
              <AccordionContent
                forceMount
                className="pb-5 leading-relaxed text-muted-foreground"
              >
                {item.answer}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  );
}
