import { SIGN_UP_OFFER } from '@data/app-links';
import type { Competitor } from '@data/competitors.data';
import { getComparisonRelatedLinks } from '@data/related-links.data';
import Card from '@ui/card/Card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@ui/primitives/table';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import ButtonRequestAccess from '@web-components/buttons/request-access/button-request-access/ButtonRequestAccess';
import RelatedLinks from '@web-components/content/RelatedLinks';
import PageLayout from '@web-components/PageLayout';
import { Check, X } from 'lucide-react';
import Link from 'next/link';

interface ComparisonCellProps {
  value: boolean | string;
  isBold?: boolean;
}

function ComparisonCell({
  value,
  isBold = false,
}: ComparisonCellProps): React.ReactElement {
  if (typeof value === 'boolean') {
    return value ? (
      <Check className="size-4 text-success mx-auto" />
    ) : (
      <X className="size-4 text-destructive mx-auto" />
    );
  }
  return (
    <span className={`text-sm${isBold ? ' font-semibold' : ''}`}>{value}</span>
  );
}

export default function ComparisonPage({
  competitor,
}: {
  competitor: Competitor;
}) {
  return (
    <PageLayout
      title={`Genfeed vs ${competitor.name}`}
      description={`Why Genfeed tracks revenue and ${competitor.name} doesn't. Compare features and pricing.`}
    >
      <section className="max-w-4xl mx-auto py-20 text-center">
        <Heading as="h2" className="mb-4" size="section">
          Genfeed vs {competitor.name}
        </Heading>
        <Text as="p" color="muted" size="xl">
          {competitor.tagline}
        </Text>
      </section>

      <section className="max-w-5xl mx-auto pb-20">
        <Table isStriped size="md">
          <TableHeader>
            <TableRow>
              <TableHead>Feature</TableHead>
              <TableHead align="center">{competitor.name}</TableHead>
              <TableHead align="center" tone="highlight">
                Genfeed
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {competitor.comparisonTable.map(
              (row: (typeof competitor.comparisonTable)[0]) => (
                <TableRow key={row.feature}>
                  <TableHead scope="row" variant="row">
                    {row.feature}
                  </TableHead>
                  <TableCell align="center">
                    <ComparisonCell value={row.competitor} />
                  </TableCell>
                  <TableCell align="center" tone="highlight">
                    <ComparisonCell value={row.genfeed} isBold />
                  </TableCell>
                </TableRow>
              ),
            )}
          </TableBody>
        </Table>
      </section>

      <section className="max-w-4xl mx-auto pb-20">
        <Heading as="h2" className="mb-6 text-center" size="3xl">
          Which one fits your work
        </Heading>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Card isHeaderInside label={`Choose ${competitor.name} when`}>
            <Text as="p" size="sm">
              {competitor.whenToUseCompetitor}.
            </Text>
            <Text as="p" className="mt-3" color="muted" size="sm">
              Built for: {competitor.targetAudience}
            </Text>
            <Text as="p" className="mt-1" color="muted" size="sm">
              Pricing: {competitor.pricing}
            </Text>
          </Card>
          <Card isHeaderInside label="Choose Genfeed when">
            <Text as="p" size="sm">
              {competitor.whenToUseGenFeed}.
            </Text>
            <Text as="p" className="mt-3" color="muted" size="sm">
              {SIGN_UP_OFFER} Or self-host the open-source Community build under
              AGPL-3.0.
            </Text>
          </Card>
        </div>
      </section>

      <section className="max-w-4xl mx-auto pb-20">
        <Card isHeaderInside label={`What ${competitor.name} does well`}>
          <ul className="space-y-2 text-left">
            {competitor.strengths.map((strength: string) => (
              <li key={strength} className="flex items-start gap-2">
                <Check className="size-4 text-success mt-1 flex-shrink-0" />
                <span className="text-sm">{strength}</span>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      <section className="max-w-4xl mx-auto pb-20">
        <Card label="Why Genfeed" isCentered>
          <ul className="space-y-2 mb-6 text-left max-w-md mx-auto">
            {competitor.genfeedAdvantages.map((advantage: string) => (
              <li key={advantage} className="flex items-start gap-2">
                <Check className="size-4 text-success mt-1 flex-shrink-0" />
                <span className="text-sm">{advantage}</span>
              </li>
            ))}
          </ul>
          <ButtonRequestAccess />
          <Link href="/pricing" className="link mt-4 block">
            View Pricing
          </Link>
        </Card>
      </section>

      <RelatedLinks
        links={getComparisonRelatedLinks(competitor.slug)}
        title="Compare other tools"
      />
    </PageLayout>
  );
}
