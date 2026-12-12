import { MARKETING_ASSETS } from '@data/marketing-assets.data';
import { CardGap, CardPadding } from '@genfeedai/contracts';
import type { AgentClientVisualProps } from '@props/agent-client.props';
import Card from '@ui/card/Card';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { getAgentClientsCopy } from '@website-src/i18n/copy/agent-clients';
import { DEFAULT_MARKETING_LOCALE } from '@website-src/i18n/locale-codes';
import { ArrowRight } from 'lucide-react';
import Image from 'next/image';

export default function AgentClientExamples({
  client,
  locale = DEFAULT_MARKETING_LOCALE,
}: AgentClientVisualProps): React.ReactElement {
  const { examples } = getAgentClientsCopy(locale);

  return (
    <section className="container mx-auto px-6 py-12 sm:py-20">
      <div className="mb-10 flex max-w-2xl flex-col gap-4">
        <Text as="p" variant="eyebrow" color="gray-800">
          {examples.eyebrow}
        </Text>
        <Heading as="h2" size="section">
          {examples.titleBefore(client.name)}
          <br />
          {examples.titleAfter}
        </Heading>
        <Text as="p" className="mt-1" variant="lede">
          {examples.intro}
        </Text>
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        {examples.figures.map(({ alt, asset, prompt, title }) => (
          <Card
            as="article"
            className="overflow-hidden"
            gap={CardGap.NONE}
            key={asset}
            padding={CardPadding.NONE}
          >
            <figure className="m-0">
              <div className="relative aspect-[4/3] border-b border-border">
                <Image
                  alt={alt}
                  className="object-cover outline-media"
                  fill
                  sizes="(min-width: 768px) 50vw, 100vw"
                  src={MARKETING_ASSETS[asset].src}
                />
              </div>
              <figcaption className="flex flex-col p-6">
                <Text as="p" variant="meta">
                  {examples.illustrative}
                </Text>
                <Heading as="h3" className="mt-2" size="xl">
                  {title}
                </Heading>
                <Text
                  as="p"
                  className="mt-4 leading-7"
                  color="muted"
                  size="base"
                >
                  “{prompt}”
                </Text>
              </figcaption>
            </figure>
          </Card>
        ))}
      </div>
      <ul className="mt-10 grid gap-6 border-t border-border pt-8 md:grid-cols-2">
        {client.examplePrompts.map((prompt) => (
          <li
            className="flex items-start gap-3 text-base leading-7 text-muted-foreground"
            key={prompt}
          >
            <ArrowRight
              aria-hidden
              className="mt-1.5 size-4 shrink-0 text-foreground"
            />
            <span>“{prompt}”</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
