import { getAppSignUpUrl } from '@data/app-links';
import {
  POSTIZ_ALTERNATIVE_DESCRIPTION,
  POSTIZ_ALTERNATIVE_FAQ,
  POSTIZ_ALTERNATIVE_H1,
  POSTIZ_ALTERNATIVE_ROWS,
  POSTIZ_CHECKED_ON,
  POSTIZ_STAY_REASONS,
  POSTIZ_SWITCH_STEPS,
} from '@data/postiz-alternative.data';
import { ButtonSize, ButtonVariant, CardPadding } from '@genfeedai/contracts';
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
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import FaqGrid from '@web-components/content/FaqGrid';
import MarketingEntrance from '@web-components/MarketingEntrance';
import PageLayout from '@web-components/PageLayout';
import { ArrowRight, Check } from 'lucide-react';
import Link from 'next/link';

const SECTION = 'gsap-section mx-auto max-w-5xl px-6 pb-16';
const LINK = 'font-semibold text-foreground underline-offset-4 hover:underline';

export default function PostizAlternativeContent(): React.ReactElement {
  return (
    <MarketingEntrance>
      <PageLayout
        compact
        description={POSTIZ_ALTERNATIVE_DESCRIPTION}
        heroActions={
          <>
            <ButtonTracked
              asChild
              size={ButtonSize.PUBLIC}
              trackingData={{ action: 'start' }}
              trackingName="postiz_alternative_hero_click"
            >
              <Link
                href={getAppSignUpUrl()}
                rel="noopener noreferrer"
                target="_blank"
              >
                Start creating
                <ArrowRight className="size-4" />
              </Link>
            </ButtonTracked>
            <ButtonTracked
              asChild
              size={ButtonSize.PUBLIC}
              trackingData={{ action: 'mcp' }}
              trackingName="postiz_alternative_hero_click"
              variant={ButtonVariant.SECONDARY}
            >
              <Link href="/mcp/schedule-social-posts">Schedule with MCP</Link>
            </ButtonTracked>
          </>
        }
        title={POSTIZ_ALTERNATIVE_H1}
      >
        <section className={SECTION}>
          <Heading as="h2" className="mb-2" size="2xl">
            Genfeed and Postiz, side by side
          </Heading>
          <Text as="p" className="mb-8 max-w-3xl" color="muted">
            Both are open source and both have an MCP server, so an agent can
            work with either. The difference is what happens before the post is
            scheduled. Postiz facts come from its pricing page and MCP docs,
            read {POSTIZ_CHECKED_ON}.
          </Text>
          <Table isStriped size="md">
            <TableHeader>
              <TableRow>
                <TableHead>Feature</TableHead>
                <TableHead align="center">Postiz</TableHead>
                <TableHead align="center" tone="highlight">
                  Genfeed
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {POSTIZ_ALTERNATIVE_ROWS.map((row) => (
                <TableRow key={row.feature}>
                  <TableHead scope="row" variant="row">
                    {row.feature}
                  </TableHead>
                  <TableCell align="center">
                    <span className="text-sm">{row.postiz}</span>
                  </TableCell>
                  <TableCell align="center" tone="highlight">
                    <span className="text-sm font-semibold">{row.genfeed}</span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Text as="p" className="mt-4" color="muted" size="sm">
            Full feature table on{' '}
            <Link className={LINK} href="/vs/postiz">
              Genfeed vs Postiz
            </Link>
            .
          </Text>
        </section>

        <section className={SECTION}>
          <Heading as="h2" className="mb-6" size="2xl">
            Switch from Postiz in three steps
          </Heading>
          <ol className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {POSTIZ_SWITCH_STEPS.map((step, index) => (
              <li key={step.title}>
                <Card className="h-full" padding={CardPadding.LG}>
                  <Text as="p" variant="eyebrow" color="gray-800">
                    Step {index + 1}
                  </Text>
                  <Heading as="h3" className="mt-2 mb-2" size="md">
                    {step.title}
                  </Heading>
                  <Text as="p" color="muted" size="sm">
                    {step.detail}
                  </Text>
                </Card>
              </li>
            ))}
          </ol>
        </section>

        <section className={SECTION}>
          <Heading as="h2" className="mb-6" size="2xl">
            When to stay on Postiz
          </Heading>
          <Card padding={CardPadding.LG}>
            <ul className="flex flex-col gap-3">
              {POSTIZ_STAY_REASONS.map((reason) => (
                <li className="flex gap-3 text-sm text-foreground" key={reason}>
                  <Check
                    aria-hidden
                    className="mt-0.5 size-4 shrink-0 text-success"
                  />
                  {reason}
                </li>
              ))}
            </ul>
          </Card>
        </section>

        <section className="gsap-section mx-auto max-w-4xl px-6 pb-16">
          <Heading as="h2" className="mb-8 text-center" size="2xl">
            Postiz alternative: frequently asked questions
          </Heading>
          <FaqGrid items={[...POSTIZ_ALTERNATIVE_FAQ]} />
        </section>

        <section className={SECTION}>
          <Heading as="h2" className="mb-4" size="2xl">
            Keep reading
          </Heading>
          <ul className="flex flex-wrap gap-x-6 gap-y-2">
            <li>
              <Link className={LINK} href="/vs/postiz">
                Genfeed vs Postiz
              </Link>
            </li>
            <li>
              <Link className={LINK} href="/mcp/schedule-social-posts">
                Schedule social posts with MCP
              </Link>
            </li>
            <li>
              <Link className={LINK} href="/best/open-source-ai-content-tools">
                Best open-source AI content tools
              </Link>
            </li>
            <li>
              <Link className={LINK} href="/vs">
                All comparisons
              </Link>
            </li>
          </ul>
        </section>
      </PageLayout>
    </MarketingEntrance>
  );
}
