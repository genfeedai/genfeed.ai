import { getAppSignUpUrl } from '@data/app-links';
import type { Product } from '@data/products.data';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { GithubIcon } from '@genfeedai/helpers/ui/icons/brands';
import Card from '@ui/card/Card';
import { Button } from '@ui/primitives/button';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import Link from 'next/link';

import { GitHubLink } from './github-link';
import ProductCTAButton from './product-cta-button';

type Props = {
  cta: Product['cta'];
  ctaBody?: Product['ctaBody'];
  githubUrl: Product['githubUrl'];
  name: Product['name'];
  opensAgentConnect: Product['opensAgentConnect'];
  status: Product['status'];
};

export default function ProductFinalCTA({
  cta,
  ctaBody,
  githubUrl,
  name,
  opensAgentConnect,
  status,
}: Props) {
  const bodyText = ctaBody ?? `Get started with ${name} on Genfeed.`;

  return (
    <section className="max-w-4xl mx-auto pb-20">
      <Card isCentered>
        <Heading size="2xl" className="mb-4">
          Ready to Get Started with {name}?
        </Heading>
        <Text as="p" color="muted" className="mb-6">
          {bodyText}
        </Text>
        <div className="flex flex-col sm:flex-row items-center gap-4 justify-center">
          {status && githubUrl ? (
            <>
              <ProductCTAButton
                cta={cta}
                opensAgentConnect={opensAgentConnect}
              />
              <GitHubLink href={githubUrl} variant={ButtonVariant.GHOST}>
                View Source
              </GitHubLink>
            </>
          ) : githubUrl ? (
            <Button asChild size={ButtonSize.PUBLIC}>
              <Link href={githubUrl} target="_blank" rel="noopener noreferrer">
                <GithubIcon className="size-5" />
                View on GitHub →
              </Link>
            </Button>
          ) : opensAgentConnect ? (
            <ProductCTAButton cta={cta} opensAgentConnect={opensAgentConnect} />
          ) : (
            <Link
              href={getAppSignUpUrl()}
              className="text-primary hover:underline text-lg"
            >
              {cta} →
            </Link>
          )}
        </div>
      </Card>
    </section>
  );
}
