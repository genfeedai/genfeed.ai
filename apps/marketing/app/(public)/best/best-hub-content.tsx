import { BEST_LISTS } from '@data/best-lists.data';
import { getBestHubRelatedLinks } from '@data/related-links.data';
import Card from '@ui/card/Card';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import RelatedLinks from '@web-components/content/RelatedLinks';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import Link from 'next/link';

export default function BestHubContent() {
  return (
    <MarketingEntrance sections={false}>
      <PageLayout
        title="Best AI content tools"
        description="Guides to AI tools for content creation, grouped by the job they do. Each links to a side-by-side comparison with Genfeed."
      >
        <section className="container mx-auto px-6 py-20 gsap-hero">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 gsap-grid">
            {BEST_LISTS.map((list) => (
              <Card key={list.slug} className="flex flex-col gsap-card">
                <Heading as="h2" size="lg">
                  {list.heading}
                </Heading>
                <Text as="p" className="mt-1" color="muted" size="sm">
                  {list.intro}
                </Text>
                <div className="mt-auto pt-4">
                  <Link
                    href={`/best/${list.slug}`}
                    className="text-sm font-semibold text-primary hover:underline"
                  >
                    Read the guide &rarr;
                  </Link>
                </div>
              </Card>
            ))}
          </div>
        </section>

        <RelatedLinks
          links={getBestHubRelatedLinks()}
          title="Prefer a head-to-head?"
        />
      </PageLayout>
    </MarketingEntrance>
  );
}
