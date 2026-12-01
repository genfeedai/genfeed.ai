import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import HomeAppScreenFigure from './_app-screen';
import { localizeAppScreens } from './_assets';

/**
 * The half of the product a generator does not have: what happens before the
 * brief and after the file.
 */
export default function HomeLoop({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}): React.ReactElement {
  const copy = getHomeCopy(locale);

  const screens = localizeAppScreens(copy.screens);

  return (
    <section
      id="loop"
      className="gen-section-spacing border-b border-foreground/5"
    >
      <div className="container mx-auto px-6">
        <div className="mb-10 flex max-w-3xl flex-col gap-4" data-reveal="up">
          <Text className="text-xs font-semibold uppercase tracking-label text-foreground/80">
            {copy.loop.eyebrow}
          </Text>
          <Heading
            id="home-loop-heading"
            as="h2"
            className="text-4xl font-semibold leading-tight tracking-[-0.02em] sm:text-5xl"
          >
            {copy.loop.title}
          </Heading>
          <Text className="max-w-2xl text-base leading-7 gen-text-muted">
            {copy.loop.body}
          </Text>
        </div>

        <ol
          aria-labelledby="home-loop-heading"
          className="grid grid-cols-1 gap-px bg-foreground/10 sm:grid-cols-2 lg:grid-cols-4"
        >
          {copy.loop.steps.map((step, index) => (
            <li
              key={step.title}
              className="flex flex-col gap-3 bg-background p-8"
              data-reveal="up"
            >
              <Text className="text-xs font-semibold tabular-nums text-foreground/50">
                0{index + 1}
              </Text>
              <Heading
                as="h3"
                className="text-xl font-semibold text-foreground"
              >
                {step.title}
              </Heading>
              <Text className="text-sm leading-6 text-foreground/80">
                {step.description}
              </Text>
            </li>
          ))}
        </ol>

        <div className="mt-12 grid gap-6 lg:grid-cols-2">
          <HomeAppScreenFigure screen={screens.postDraft} />
          <HomeAppScreenFigure screen={screens.postScheduled} />
        </div>
      </div>
    </section>
  );
}
