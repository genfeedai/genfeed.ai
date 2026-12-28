import type { Product } from '@data/products.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { GithubIcon } from '@genfeedai/helpers/ui/icons/brands';
import { getPlanLabel } from '@genfeedai/pricing';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import Link from 'next/link';

import ProductCTAButton from './product-cta-button';

type Props = {
  cta: Product['cta'];
  githubUrl: Product['githubUrl'];
  opensAgentConnect: Product['opensAgentConnect'];
  pricing: Product['pricing'];
  status: Product['status'];
};

export default function ProductPricingCTA({
  cta,
  githubUrl,
  opensAgentConnect,
  pricing,
  status,
}: Props) {
  return (
    <section className="max-w-4xl mx-auto pb-20">
      <Card isCentered isSelected>
        <Heading size="2xl" className="mb-2">
          Recommended plan
        </Heading>
        <div className="text-4xl font-semibold mb-4">
          {getPlanLabel(pricing.recommended)}
        </div>
        <Text as="p" size="lg" className="mb-6 text-muted-foreground">
          {pricing.why}
        </Text>
        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          {status && githubUrl ? (
            <>
              <ProductCTAButton
                cta={cta}
                opensAgentConnect={opensAgentConnect}
              />
              <Button
                variant={ButtonVariant.SECONDARY}
                size={ButtonSize.PUBLIC}
                asChild
              >
                <Link
                  href={githubUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <GithubIcon className="size-5" />
                  View Source
                </Link>
              </Button>
            </>
          ) : githubUrl ? (
            <Button
              variant={ButtonVariant.SECONDARY}
              size={ButtonSize.PUBLIC}
              asChild
            >
              <Link href={githubUrl} target="_blank" rel="noopener noreferrer">
                <GithubIcon className="size-5" />
                View on GitHub
              </Link>
            </Button>
          ) : (
            <>
              <ProductCTAButton
                cta={cta}
                opensAgentConnect={opensAgentConnect}
              />
              <Button
                variant={ButtonVariant.SECONDARY}
                size={ButtonSize.PUBLIC}
                asChild
              >
                <Link href="/pricing">View All Pricing</Link>
              </Button>
            </>
          )}
        </div>
      </Card>
    </section>
  );
}
