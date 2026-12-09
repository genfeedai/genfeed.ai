import { competitors } from '@data/competitors.data';
import Card from '@ui/card/Card';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import Link from 'next/link';

export default function VsHubContent() {
  return (
    <MarketingEntrance sections={false}>
      <PageLayout
        title="Compare Genfeed"
        description="See how Genfeed compares to other AI content platforms. Choose the right tool for your needs."
      >
        <section className="container mx-auto px-6 py-20 gsap-hero">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 gsap-grid">
            {competitors.map((competitor) => (
              <Card key={competitor.slug} className="flex flex-col gsap-card">
                <Heading as="h3" size="lg">
                  {competitor.name}
                </Heading>
                <Text as="p" className="mt-1" color="muted" size="sm">
                  {competitor.tagline}
                </Text>
                <Text as="p" className="mt-3" color="muted" size="sm">
                  {competitor.pricing}
                </Text>
                <div className="mt-auto pt-4">
                  <Link
                    href={`/vs/${competitor.slug}`}
                    className="text-sm font-semibold text-primary hover:underline"
                  >
                    Compare &rarr;
                  </Link>
                </div>
              </Card>
            ))}
          </div>
        </section>
      </PageLayout>
    </MarketingEntrance>
  );
}
