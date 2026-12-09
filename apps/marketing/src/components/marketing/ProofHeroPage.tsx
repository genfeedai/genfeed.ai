import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import type { ReactNode } from 'react';

export interface ProofHeroPageProps {
  children: ReactNode;
  compact?: boolean;
  description?: ReactNode;
  heroActions?: ReactNode;
  heroProof?: ReactNode;
  heroVisual?: ReactNode;
  title: ReactNode;
}

export default function ProofHeroPage({
  children,
  compact = false,
  description,
  heroActions,
  heroProof,
  heroVisual,
  title,
}: ProofHeroPageProps): React.ReactElement {
  return (
    <>
      <section className="relative overflow-hidden border-b border-border pb-12">
        <div className="container mx-auto px-6">
          <div
            className={[
              compact
                ? 'grid grid-cols-1 items-start gap-10 pt-16 pb-4 lg:gap-14'
                : 'grid grid-cols-1 min-h-[calc(100vh-8rem)] items-center gap-10 py-8 lg:gap-14',
              heroVisual
                ? 'lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]'
                : 'lg:grid-cols-1',
            ].join(' ')}
          >
            <div className="max-w-2xl">
              <Heading as="h1" size={compact ? 'section' : 'display'}>
                {title}
              </Heading>

              {description ? (
                <Text as="p" className="mt-6 max-w-xl" variant="lede">
                  {description}
                </Text>
              ) : null}

              {heroActions ? (
                <div className="mt-8 flex flex-wrap gap-3" data-hero-cta>
                  {heroActions}
                </div>
              ) : null}

              {heroProof ? <div className="mt-8">{heroProof}</div> : null}
            </div>

            {heroVisual ? (
              <div className="w-full lg:justify-self-end">{heroVisual}</div>
            ) : null}
          </div>
        </div>
      </section>

      <div className="relative pt-16 sm:pt-24">{children}</div>
    </>
  );
}
