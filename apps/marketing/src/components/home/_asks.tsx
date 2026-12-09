import { AGENT_PROMPTS } from '@data/agent-prompts.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { localizeHref } from '@website-src/i18n/marketing-locales';
import Link from 'next/link';

/**
 * What you can ask the agent for.
 *
 * This section carries the job the old format grid failed: showing what is
 * possible without reading as an inventory. Each row is a request in the
 * reader's own words and the thing that comes back, and links to the page for
 * that audience — which is where articles about these jobs send their traffic.
 */
export default function HomeAsks({
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}): React.ReactElement {
  const copy = getHomeCopy(locale);

  return (
    <section
      className="gen-section-spacing-lg border-b border-border"
      id="asks"
    >
      <div className="container mx-auto px-6">
        <div className="mb-16 grid gap-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(320px,0.55fr)] lg:items-end">
          <div className="flex flex-col gap-4" data-reveal="up">
            <Heading as="h2" className="max-w-3xl" size="section">
              {copy.asks.title}
            </Heading>
            <Text className="max-w-2xl" variant="lede">
              {copy.asks.body}
            </Text>
          </div>

          <div className="lg:justify-self-end" data-reveal="up">
            <ButtonTracked
              asChild
              size={ButtonSize.PUBLIC}
              trackingData={{ action: 'see_agent_asks' }}
              trackingName="home_asks_click"
              variant={ButtonVariant.SECONDARY}
            >
              <Link href={localizeHref('/agent', locale)}>{copy.asks.cta}</Link>
            </ButtonTracked>
          </div>
        </div>

        <ul className="grid grid-cols-1 gap-x-12 border-t border-border sm:grid-cols-2">
          {AGENT_PROMPTS.map((basePrompt, index) => {
            const prompt = { ...basePrompt, ...copy.asks.prompts[index] };
            return (
              <li
                key={basePrompt.ask}
                className="border-b border-border py-8"
                data-reveal="up"
              >
                <Heading as="h3" size="xl">
                  &ldquo;{prompt.ask}&rdquo;
                </Heading>
                {/* `Text` is a span by default, so the result needs to be a
                  block or the destination link wraps onto the same line. */}
                <Text as="p" className="mt-3 leading-6" color="muted" size="sm">
                  {prompt.result}
                </Text>
                <Button
                  asChild
                  className="mt-4 text-sm font-semibold underline"
                  size={ButtonSize.INLINE}
                  textTransform="none"
                  variant={ButtonVariant.LINK}
                  withWrapper={false}
                >
                  <Link href={localizeHref(prompt.href, locale)}>
                    {prompt.hrefLabel}
                  </Link>
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
