import { MARKETING_ASSETS } from '@data/marketing-assets.data';
import type { AgentClientVisualProps } from '@props/agent-client.props';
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
      <div className="mb-10 max-w-2xl">
        <p className="mb-4 text-xs font-semibold uppercase tracking-label text-foreground/70">
          {examples.eyebrow}
        </p>
        <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          {examples.titleBefore(client.name)}
          <br />
          {examples.titleAfter}
        </h2>
        <p className="mt-5 text-base leading-7 text-foreground/80">
          {examples.intro}
        </p>
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        {examples.figures.map(({ alt, asset, prompt, title }) => (
          <figure
            key={asset}
            className="overflow-hidden rounded-xl border border-foreground/10 bg-card"
          >
            <div className="relative aspect-[4/3]">
              <Image
                alt={alt}
                className="object-cover"
                fill
                sizes="(min-width: 768px) 50vw, 100vw"
                src={MARKETING_ASSETS[asset].src}
              />
            </div>
            <figcaption className="p-6">
              <p className="text-xs text-foreground/70">
                {examples.illustrative}
              </p>
              <h3 className="mt-2 text-xl font-semibold">{title}</h3>
              <p className="mt-4 text-base leading-7 text-foreground/80">
                “{prompt}”
              </p>
            </figcaption>
          </figure>
        ))}
      </div>
      <div className="mt-10 grid gap-6 border-t border-foreground/10 pt-8 md:grid-cols-2">
        {client.examplePrompts.map((prompt) => (
          <p
            className="flex items-start gap-3 text-base leading-7 text-foreground/80"
            key={prompt}
          >
            <ArrowRight aria-hidden className="mt-1.5 size-4 shrink-0" />
            <span>“{prompt}”</span>
          </p>
        ))}
      </div>
    </section>
  );
}
