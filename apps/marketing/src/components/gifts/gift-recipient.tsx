import type { GiftPage } from '@data/gift-pages';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { giftLabels } from './gift-labels';
import { GiftNote } from './gift-note';
import { GiftLetter } from './gift-sections';
import { GiftMedallion, GiftPicture } from './gift-visual';

export interface GiftRecipientProps {
  page: GiftPage;
}

/** One question, an example, and room to write. Only the note prints. */
export function GiftRecipient({ page }: GiftRecipientProps) {
  const { example, locale, slug, subject, subtitle, title } = page;
  const image = page.image ?? page.ogImage;
  return (
    <div className="container mx-auto grid items-start gap-12 px-6 pb-16 pt-4 md:pb-24 md:pt-12 lg:grid-cols-2 lg:gap-16 print:block print:p-0">
      <div className="min-w-0">
        <Heading
          as="h1"
          className="font-serif font-normal print:text-background"
          size="display"
        >
          {title}
        </Heading>
        <Text
          as="p"
          className="mb-10 mt-6 print:text-background"
          variant="lede"
        >
          {subtitle}
        </Text>
        <GiftNote locale={locale} />
      </div>
      <div className="min-w-0 space-y-8 print:hidden">
        {image ? (
          <div
            className={
              page.image
                ? 'relative aspect-video overflow-hidden rounded-3xl border border-border'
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
          <GiftLetter label={giftLabels[locale].example} text={example} />
        )}
      </div>
    </div>
  );
}
