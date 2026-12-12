import { getUseCasePresetPages } from '@data/use-case-presets.data';
import { getUseCaseAudienceName, type UseCase } from '@data/use-cases.data';
import { getPlanLabel } from '@genfeedai/pricing';
import { PresetCard } from '@public/presets/presets-content';
import CardIcon from '@ui/card/icon/CardIcon';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import AgentFirstActions from '@web-components/buttons/agent-first-actions/AgentFirstActions';
import HeroProofRail from '@web-components/marketing/HeroProofRail';
import PageLayout from '@web-components/PageLayout';
import { Check, X } from 'lucide-react';
import Link from 'next/link';

export default function UseCasesContent({ useCase }: { useCase: UseCase }) {
  const recommendedPlan = getPlanLabel(useCase.pricing.recommended);
  const presets = getUseCasePresetPages(useCase);

  return (
    <PageLayout
      title={useCase.title}
      description={useCase.description}
      variant="proof"
      compact
      heroActions={
        <>
          <AgentFirstActions trackingName="use_case_hero_click" />
          <Link href="/pricing" className="link block self-center">
            View All Pricing
          </Link>
        </>
      }
      heroProof={
        <HeroProofRail
          title="Target audience"
          items={[
            { label: 'Built for', value: useCase.audience },
            { label: 'Recommended plan', value: recommendedPlan },
            {
              label: 'Expected outcome',
              value: useCase.results[0] ?? 'Faster execution',
            },
          ]}
        />
      }
    >
      <section className="max-w-6xl mx-auto pb-20">
        <GridFrame>
          <GridFrameRow columns={2}>
            <GridFrameCell padding="lg">
              <Heading as="h3" className="mb-6" size="sm">
                Problems
              </Heading>
              <ul className="space-y-4">
                {useCase.painPoints.map((pain: string) => (
                  <li key={pain} className="flex items-start gap-3">
                    <X className="size-4 text-destructive mt-0.5 shrink-0" />
                    <Text color="muted" size="sm">
                      {pain}
                    </Text>
                  </li>
                ))}
              </ul>
            </GridFrameCell>
            <GridFrameCell padding="lg">
              <Heading as="h3" className="mb-6" size="sm">
                Solutions
              </Heading>
              <ul className="space-y-4">
                {useCase.solutions.map((solution: string) => (
                  <li key={solution} className="flex items-start gap-3">
                    <Check className="size-4 text-success mt-0.5 shrink-0" />
                    <Text color="muted" size="sm">
                      {solution}
                    </Text>
                  </li>
                ))}
              </ul>
            </GridFrameCell>
          </GridFrameRow>
        </GridFrame>
      </section>

      <section className="max-w-4xl mx-auto pb-20">
        <Heading as="h2" className="mb-10 text-center" size="section">
          How it works
        </Heading>
        <GridFrame>
          <GridFrameRow as="ol" columns={1}>
            {useCase.workflow.map((step) => (
              <GridFrameCell
                as="li"
                className="flex items-start gap-5"
                key={step.step}
              >
                <CardIcon
                  tone="neutral"
                  size="lg"
                  isBordered
                  icon={
                    <span className="text-muted-foreground tabular-nums">
                      {step.step}
                    </span>
                  }
                />
                <div>
                  <Heading as="h4" className="mb-1" size="lg">
                    {step.title}
                  </Heading>
                  <Text as="p" color="muted" size="sm">
                    {step.description}
                  </Text>
                  <Text as="p" className="mt-1" color="muted" size="sm">
                    {step.example}
                  </Text>
                </div>
              </GridFrameCell>
            ))}
          </GridFrameRow>
        </GridFrame>
      </section>

      {presets.length > 0 ? (
        <section className="max-w-6xl mx-auto pb-20">
          <Heading as="h2" className="mb-3 text-center" size="section">
            Presets for {getUseCaseAudienceName(useCase)}
          </Heading>
          <Text as="p" className="mb-10 text-center" color="muted">
            One step from a brief to a finished piece. Each shows a real result.
          </Text>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {presets.map((page) => (
              <PresetCard key={page.key} page={page} />
            ))}
          </ul>
          <Text as="p" className="mt-6 text-center" color="muted" size="sm">
            <Link href="/presets" className="link">
              Every preset
            </Link>
          </Text>
        </section>
      ) : null}

      {useCase.results.length > 0 && (
        <section className="max-w-4xl mx-auto pb-20">
          <Heading as="h2" className="mb-10 text-center" size="section">
            Results
          </Heading>
          <GridFrame>
            <GridFrameRow as="ul" columns={2}>
              {useCase.results.map((result) => (
                <GridFrameCell
                  as="li"
                  className="flex items-start gap-3"
                  key={result}
                  padding="sm"
                >
                  <Check className="size-4 text-success mt-0.5 shrink-0" />
                  <Text color="muted" size="sm">
                    {result}
                  </Text>
                </GridFrameCell>
              ))}
            </GridFrameRow>
          </GridFrame>
        </section>
      )}

      {useCase.relatedLink ? (
        <section className="max-w-4xl mx-auto pb-12">
          <Text as="p" className="text-center" color="muted">
            {useCase.relatedLink.description}{' '}
            <Link href={useCase.relatedLink.href} className="link">
              {useCase.relatedLink.label}
            </Link>
          </Text>
        </section>
      ) : null}

      <section className="max-w-4xl mx-auto pb-20">
        <GridFrame>
          <GridFrameRow>
            <GridFrameCell className="flex flex-col items-center gap-6 text-center sm:p-10">
              <div>
                <Heading as="h3" className="mb-2" size="section">
                  {recommendedPlan}
                </Heading>
                <Text as="p" color="muted">
                  {useCase.pricing.why}
                </Text>
              </div>
              <div className="flex flex-row flex-wrap items-center justify-center gap-4">
                <AgentFirstActions trackingName="use_case_cta_click" />
              </div>
              <Link href="/pricing" className="link block">
                View All Pricing
              </Link>
            </GridFrameCell>
          </GridFrameRow>
        </GridFrame>
      </section>
    </PageLayout>
  );
}
