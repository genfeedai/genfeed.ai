import type { GiftPage } from '@data/gift-pages';
import { ButtonSize } from '@genfeedai/contracts';
import { EVENT_PAGES } from '@genfeedai/contracts/constants';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { filmCopy } from '@web-components/christmas/film-copy';
import { FilmStart } from '@web-components/christmas/film-start';
import { giftLabels } from './gift-labels';
import { GiftLetter } from './gift-sections';
import { GiftStartBar } from './gift-start-bar';
import { GiftMedallion, GiftPicture } from './gift-visual';

export interface GiftRecipientProps {
  page: GiftPage;
}

/** One question and an example, then the film that answers it. */
export function GiftRecipient({ page }: GiftRecipientProps) {
  const { example, locale, order, slug, subject, subtitle, title } = page;
  const image = page.image ?? page.ogImage;
  const start = order && {
    ...order,
    recipient: EVENT_PAGES[order.slug].film.recipients.find(
      (recipient) => recipient === subject,
    ),
  };
  return (
    <div className="container mx-auto grid items-start gap-12 px-6 pb-16 pt-4 md:pb-24 md:pt-12 lg:grid-cols-2 lg:gap-16">
      <div className="min-w-0">
        <Heading as="h1" className="font-serif font-normal" size="display">
          {title}
        </Heading>
        <Text as="p" className="mb-10 mt-6" variant="lede">
          {subtitle}
        </Text>
        {start && (
          <>
            <FilmStart {...start} size={ButtonSize.PUBLIC} />
            <Text as="p" className="mt-4" color="muted" size="sm">
              {filmCopy(start.locale, start.slug).t('preview')}
            </Text>
          </>
        )}
      </div>
      <div className="min-w-0 space-y-8">
        {image ? (
          <div
            className={
              page.image
                ? 'relative aspect-[4/3] overflow-hidden rounded-3xl border border-border'
                : 'relative aspect-[40/21] overflow-hidden rounded-3xl border border-border'
            }
          >
            <GiftPicture
              isPriority
              sizes="(max-width: 1024px) 100vw, 50vw"
              src={image}
            />
          </div>
        ) : (
          <GiftMedallion
            className="mx-auto h-64 bg-transparent bg-none p-0 lg:h-80"
            slug={slug}
            subject={subject}
          />
        )}
        {example && (
          <GiftLetter
            label={giftLabels[locale].example}
            slug={slug}
            text={example}
          />
        )}
      </div>
      {start && <GiftStartBar {...start} />}
    </div>
  );
}
