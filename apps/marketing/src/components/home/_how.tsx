import { GridFrame } from '@ui/primitives/grid-frame';
import { Schematic } from '@ui/primitives/schematic';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import HomeHowScene from './_how-scene';

export default function HomeHow({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}): React.ReactElement {
  const copy = getHomeCopy(locale).how;
  return (
    <section className="gen-section-spacing border-b border-border" id="how">
      <div className="container mx-auto px-6">
        <div className="mb-10 flex max-w-3xl flex-col gap-4" data-reveal="up">
          <Text as="p" variant="eyebrow" color="gray-800">
            {copy.eyebrow}
          </Text>
          <Heading as="h2" id="home-workflow-heading" size="section">
            {copy.title}
          </Heading>
          <Text className="max-w-2xl" variant="lede">
            {copy.body}
          </Text>
        </div>

        <GridFrame>
          <Schematic padding="lg">
            <HomeHowScene copy={copy} />
          </Schematic>
        </GridFrame>
      </div>
    </section>
  );
}
