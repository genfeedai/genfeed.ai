import { useCases } from '@data/use-cases.data';
import Card from '@ui/card/Card';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import Link from 'next/link';

export default function UseCasesHubContent() {
  return (
    <MarketingEntrance sections={false}>
      <PageLayout
        title="Genfeed use cases"
        description="What creators, agencies, e-commerce brands, marketers and founders ask their agent to make with Genfeed, and where they review and publish it."
      >
        <section className="container mx-auto px-6 py-20 gsap-hero">
          <Text as="p" className="mb-8 text-center" color="muted">
            Turn a single photo into nine camera moves.{' '}
            <Link href="/workflows/fashion-camera-loop" className="link">
              Explore the Fashion Camera Loop
            </Link>
          </Text>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 gsap-grid">
            {useCases.map((useCase) => (
              <Card key={useCase.slug} className="flex flex-col gsap-card">
                {/* PageLayout owns the page H1; card titles are the first
                    level below it, so they must be H2 and not skip a level. */}
                <Heading as="h2" size="lg">
                  {useCase.subtitle}
                </Heading>
                <Text as="p" className="mt-1" color="muted" size="sm">
                  {useCase.headline}
                </Text>
                <Text as="p" className="mt-3" color="muted" size="sm">
                  {useCase.audience}
                </Text>
                <div className="mt-auto pt-4">
                  <Link
                    href={`/use-cases/${useCase.slug}`}
                    className="text-sm font-semibold text-primary hover:underline"
                  >
                    Read the use case &rarr;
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
