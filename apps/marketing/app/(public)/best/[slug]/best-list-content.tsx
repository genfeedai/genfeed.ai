import { type BestList, getBestListEntries } from '@data/best-lists.data';
import { getBestListRelatedLinks } from '@data/related-links.data';
import Card from '@ui/card/Card';
import { Text } from '@ui/typography/text';
import ButtonRequestAccess from '@web-components/buttons/request-access/button-request-access/ButtonRequestAccess';
import RelatedLinks from '@web-components/content/RelatedLinks';
import PageLayout from '@web-components/PageLayout';
import Link from 'next/link';

export default function BestListContent({ list }: { list: BestList }) {
  const entries = getBestListEntries(list);

  return (
    <PageLayout title={list.heading} description={list.description}>
      <section className="max-w-4xl mx-auto py-20">
        <Text as="p" color="muted" size="xl">
          {list.intro}
        </Text>
        <Text as="p" className="mt-4" color="muted" size="sm">
          Published by Genfeed, so Genfeed is listed first. Each other entry
          links to our side-by-side comparison. Check each vendor's site for
          current pricing and features.
        </Text>
      </section>

      <section className="max-w-4xl mx-auto pb-12">
        <Card label="How we compare">
          <ul className="space-y-2 text-left list-disc pl-5">
            {list.criteria.map((criterion) => (
              <li key={criterion} className="text-sm">
                {criterion}
              </li>
            ))}
          </ul>
        </Card>
      </section>

      <section className="max-w-4xl mx-auto pb-20">
        <ol className="space-y-6">
          <li>
            <Card label="1. Genfeed">
              <Text as="p" size="sm">
                {list.genfeedSummary}
              </Text>
              <Text as="p" className="mt-3" size="sm">
                <strong>Pick it when:</strong> {list.genfeedBestFor}
              </Text>
              <div className="mt-4">
                <ButtonRequestAccess />
              </div>
            </Card>
          </li>
          {entries.map(({ competitor, position }) => (
            <li key={competitor.slug}>
              <Card label={`${position}. ${competitor.name}`}>
                <Text as="p" size="sm">
                  {competitor.tagline}.
                </Text>
                <Text as="p" className="mt-3" size="sm">
                  <strong>Pick it when:</strong>{' '}
                  {competitor.whenToUseCompetitor}.
                </Text>
                <Link
                  href={`/vs/${competitor.slug}`}
                  className="text-sm font-semibold text-primary hover:underline mt-3 inline-block"
                >
                  Genfeed vs {competitor.name} &rarr;
                </Link>
              </Card>
            </li>
          ))}
        </ol>
        {list.notCompared ? (
          <Text as="p" className="mt-6" color="muted" size="sm">
            {list.notCompared}
          </Text>
        ) : null}
      </section>

      <RelatedLinks
        links={getBestListRelatedLinks(list.slug)}
        title="More guides"
      />
    </PageLayout>
  );
}
