import { SIGN_UP_LABEL } from '@data/app-links';
import {
  INTEGRATION_CTA,
  type Integration,
  isAppOnlyChannel,
} from '@data/integrations.data';
import { getIntegrationRelatedLinks } from '@data/related-links.data';
import Card from '@ui/card/Card';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import ConnectAgentButton from '@web-components/buttons/connect-agent/ConnectAgentButton';
import ButtonRequestAccess from '@web-components/buttons/request-access/button-request-access/ButtonRequestAccess';
import RelatedLinks from '@web-components/content/RelatedLinks';
import HeroProofRail from '@web-components/marketing/HeroProofRail';
import PageLayout from '@web-components/PageLayout';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { useMemo } from 'react';

export default function IntegrationContent({
  integration,
}: {
  integration: Integration;
}) {
  const isAppOnly = isAppOnlyChannel(integration.slug);
  const ctaLabel = isAppOnly ? SIGN_UP_LABEL : INTEGRATION_CTA;
  const cta = isAppOnly ? (
    <ButtonRequestAccess label={ctaLabel} />
  ) : (
    <ConnectAgentButton label={ctaLabel} trackingName="integration_cta_click" />
  );
  const heroProof = useMemo(
    () => (
      <HeroProofRail
        title="What it does"
        items={[
          { label: 'Formats', value: integration.formats },
          ...(integration.results
            ? [{ label: 'Results', value: integration.results }]
            : []),
          { label: 'In short', value: integration.tagline },
        ]}
      />
    ),
    [integration],
  );

  return (
    <PageLayout
      title={integration.name}
      compact
      variant="proof"
      description={integration.description}
      heroActions={
        <>
          {cta}
          <Link href="/pricing" className="link block self-center">
            View pricing
          </Link>
        </>
      }
      heroProof={heroProof}
    >
      <section className="max-w-6xl mx-auto pb-20">
        <Heading as="h2" className="text-center mb-12" size="3xl">
          Features
        </Heading>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          {integration.features.map((feature: string) => (
            <div key={feature} className="flex items-start gap-3">
              <Check className="size-5 text-success mt-1 flex-shrink-0" />
              <span className="text-lg">{feature}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="max-w-4xl mx-auto pb-20">
        <Heading as="h2" className="text-center mb-12" size="3xl">
          How it works
        </Heading>
        <div className="space-y-8">
          {integration.workflow.map(
            (
              step: { step: number; title: string; description: string },
              index: number,
            ) => (
              <div key={step.step} className="flex items-start gap-6">
                <div className="flex-shrink-0 size-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-semibold text-lg">
                  {index + 1}
                </div>
                <div>
                  <Heading as="h3" className="mb-1" size="xl">
                    {step.title}
                  </Heading>
                  <Text as="p" color="muted">
                    {step.description}
                  </Text>
                </div>
              </div>
            ),
          )}
        </div>
      </section>

      <RelatedLinks
        links={getIntegrationRelatedLinks(integration.slug)}
        title="Connect more channels"
      />

      <section className="max-w-4xl mx-auto pb-20">
        <Card isCentered>
          <Heading as="h2" className="text-primary mb-2" size="3xl">
            {ctaLabel}
          </Heading>
          <Text as="p" className="mb-6" color="muted">
            {integration.description}
          </Text>
          {cta}
          <Link href="/pricing" className="link mt-4 block">
            View pricing
          </Link>
        </Card>
      </section>
    </PageLayout>
  );
}
