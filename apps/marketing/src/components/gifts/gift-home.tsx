import { orderByDate, upcomingDates } from '@data/gift-calendar';
import type { GiftLink, GiftPage } from '@data/gift-pages';
import { giftTheme } from '@data/gift-palette';
import { CardPadding, CardVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import Card from '@ui/card/Card';
import { focusRingClassName } from '@ui/primitives/focus-ring';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { ArrowRight } from 'lucide-react';
import { GiftDates } from './gift-dates';
import { giftLabels } from './gift-labels';
import { GiftMedallion, GiftPicture } from './gift-visual';

export interface GiftHomeProps {
  now: number;
  page: GiftPage;
}

/**
 * Columns of a card, out of two on tablets and six on desktop. The first cards
 * grow until the rest fill whole rows, so any number of events ends flush.
 */
function cardSpan(index: number, total: number) {
  const large = total % 3;
  return cn(
    index === 0 && total % 2 === 1 && 'sm:col-span-2',
    index >= large && 'lg:col-span-2',
    index < large && (large === 1 ? 'lg:col-span-6' : 'lg:col-span-3'),
  );
}

function EventGrid({
  events,
  locale,
  now,
}: {
  events: GiftLink[];
  locale: GiftPage['locale'];
  now: number;
}) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6 lg:gap-5">
      {events.map((event, index) => {
        const isWide = index === 0 && events.length % 3 === 1;
        return (
          <li className={cardSpan(index, events.length)} key={event.path}>
            <a
              className={cn(
                'block h-full rounded-card text-foreground',
                focusRingClassName,
              )}
              href={event.path}
              style={giftTheme(event.slug)}
            >
              <Card
                bodyClassName={cn(
                  'flex h-full flex-col',
                  isWide && 'lg:flex-row',
                )}
                className="h-full overflow-hidden"
                isInteractive
                padding={CardPadding.NONE}
                variant={CardVariant.BORDERED}
              >
                <div
                  className={cn(
                    'relative aspect-[16/10] overflow-hidden',
                    isWide && 'lg:aspect-[2/1] lg:w-3/5',
                  )}
                >
                  {event.image ? (
                    <GiftPicture
                      isPriority={index === 0}
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 60vw"
                      src={event.image}
                    />
                  ) : (
                    <GiftMedallion slug={event.slug} />
                  )}
                </div>
                <div
                  className={cn(
                    'flex flex-1 flex-col gap-3 p-6',
                    isWide && 'lg:justify-center lg:p-12',
                  )}
                >
                  <GiftDates
                    dates={upcomingDates(event.dates, now).slice(0, 1)}
                    locale={locale}
                  />
                  <Heading
                    as="h3"
                    className={cn(
                      'flex items-start justify-between gap-4 font-serif font-normal',
                      isWide && 'lg:text-4xl',
                    )}
                    size="2xl"
                  >
                    {event.title}
                    <ArrowRight
                      aria-hidden="true"
                      className="mt-2 size-4 shrink-0 text-primary rtl:-scale-x-100"
                    />
                  </Heading>
                  <Text
                    as="p"
                    className="line-clamp-3 leading-relaxed"
                    color="muted"
                    size="sm"
                  >
                    {event.description}
                  </Text>
                </div>
              </Card>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** Every event with a page of its own, the next one to come first. */
export function GiftHome({ now, page }: GiftHomeProps) {
  const { intro, links, locale } = page;
  const labels = giftLabels[locale];
  const { others, upcoming } = orderByDate(links, now);
  const groups = [
    { events: upcoming, title: labels.comingUp },
    { events: others, title: labels.moreOccasions },
  ].filter(({ events }) => events.length > 0);
  return (
    <>
      <div className="container mx-auto px-6 pb-12 pt-10 md:pb-16 md:pt-20">
        <Heading
          as="h1"
          className="max-w-4xl font-serif font-normal"
          size="display"
        >
          {intro?.title ?? labels.homeTitle}
        </Heading>
        <Text as="p" className="mt-6 max-w-2xl" variant="lede">
          {intro?.description ?? labels.homeIntro}
        </Text>
      </div>
      <div className="container mx-auto space-y-16 px-6 pb-16 md:space-y-20 md:pb-24">
        {groups.map(({ events, title }) => (
          <section key={title}>
            <Heading
              as="h2"
              className={cn('mb-6', groups.length === 1 && 'sr-only')}
              size="xl"
            >
              {title}
            </Heading>
            <EventGrid events={events} locale={locale} now={now} />
          </section>
        ))}
      </div>
    </>
  );
}
