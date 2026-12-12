import type { Product } from '@data/products.data';
import { CardGap, CardVariant } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';

type Props = {
  librarySections: NonNullable<Product['librarySections']>;
};

export default function ProductAgentLibrary({ librarySections }: Props) {
  return (
    <section className="max-w-6xl mx-auto pb-20">
      <Heading size="2xl" className="text-center mb-12">
        Agent library
      </Heading>
      <div className="space-y-8">
        {librarySections.map((section) => (
          <Card isHeaderInside key={section.title} label={section.title}>
            <div className="space-y-6">
              {section.description ? (
                <Text as="p" color="muted">
                  {section.description}
                </Text>
              ) : null}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {section.agents.map((agent) => (
                  <Card
                    gap={CardGap.SM}
                    key={agent.name}
                    variant={CardVariant.INSET}
                  >
                    <Text weight="semibold">{agent.name}</Text>
                    <Text as="p" size="sm" color="muted">
                      {agent.description}
                    </Text>
                  </Card>
                ))}
              </div>
            </div>
          </Card>
        ))}
      </div>
    </section>
  );
}
