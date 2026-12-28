import { getRelatedProducts, type Product } from '@data/products.data';
import { ButtonVariant } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import HeroProofRail from '@web-components/marketing/HeroProofRail';
import PageLayout from '@web-components/PageLayout';
import { Check } from 'lucide-react';
import Link from 'next/link';

import { GitHubLink } from './github-link';
import ProductAgentLibrary from './product-agent-library';
import ProductBenefits from './product-benefits';
import ProductCTAButton from './product-cta-button';
import ProductFinalCTA from './product-final-cta';
import ProductPricingCTA from './product-pricing-cta';

export default function ProductPage({ product }: { product: Product }) {
  const relatedProducts = getRelatedProducts(product.slug);

  return (
    <PageLayout
      title={product.name}
      description={product.description}
      heroActions={
        <div className="flex flex-col items-start gap-3 sm:flex-row">
          {product.status && product.githubUrl ? (
            <>
              <ProductCTAButton
                cta={product.cta}
                opensAgentConnect={product.opensAgentConnect}
              />
              <GitHubLink
                href={product.githubUrl}
                variant={ButtonVariant.GHOST}
              >
                View Source
              </GitHubLink>
            </>
          ) : product.githubUrl ? (
            <GitHubLink
              href={product.githubUrl}
              className="h-12 px-6 text-lg uppercase font-semibold"
            >
              View on GitHub
            </GitHubLink>
          ) : (
            <ProductCTAButton
              cta={product.cta}
              opensAgentConnect={product.opensAgentConnect}
            />
          )}
        </div>
      }
      heroDetails={
        <div className="flex flex-wrap items-center gap-2">
          <Badge>{product.category}</Badge>
          {product.status ? (
            <Badge variant="warning">{product.status.replace('-', ' ')}</Badge>
          ) : null}
        </div>
      }
      heroProof={
        <HeroProofRail
          title="Why teams switch"
          items={product.benefits.slice(0, 3).map((benefit) => ({
            label: benefit.problem,
            value: benefit.solution,
          }))}
        />
      }
    >
      <section className="max-w-6xl mx-auto pb-20">
        <Heading size="2xl" className="text-center mb-12">
          Key features
        </Heading>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          {product.features.map((feature) => (
            <Card
              isHeaderInside
              key={feature.title}
              label={feature.title}
              description={feature.description}
            >
              <div className="text-4xl mb-2">{feature.icon}</div>
            </Card>
          ))}
        </div>
      </section>

      {product.librarySections && product.librarySections.length > 0 && (
        <ProductAgentLibrary librarySections={product.librarySections} />
      )}

      <ProductBenefits benefits={product.benefits} />

      <section className="max-w-6xl mx-auto pb-20">
        <Heading size="2xl" className="text-center mb-12">
          Use cases
        </Heading>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {product.useCases.map((useCase) => (
            <Card
              isHeaderInside
              key={useCase.title}
              label={useCase.title}
              description={useCase.description}
            >
              <div className="bg-background p-4">
                <Text as="p" size="sm">
                  {useCase.example}
                </Text>
              </div>
            </Card>
          ))}
        </div>
      </section>

      <section className="max-w-4xl mx-auto pb-20">
        <Card isHeaderInside label="Perfect for">
          <div className="flex flex-col gap-2">
            {product.targetAudience.map((audience) => (
              <li key={audience} className="flex items-start gap-2 list-none">
                <Check className="size-4 text-success mt-1 flex-shrink-0" />
                <span>{audience}</span>
              </li>
            ))}
          </div>
        </Card>
      </section>

      {product.integrations && product.integrations.length > 0 && (
        <section className="max-w-4xl mx-auto pb-20">
          <Card isHeaderInside label="Integrations">
            <div className="flex flex-wrap justify-center gap-4">
              {product.integrations.map((integration) => (
                <Badge key={integration}>{integration}</Badge>
              ))}
            </div>
          </Card>
        </section>
      )}

      {product.relatedLinks && product.relatedLinks.length > 0 && (
        <section className="max-w-4xl mx-auto pb-20">
          <Card isHeaderInside label="Go deeper">
            <ul className="flex flex-col gap-4">
              {product.relatedLinks.map((link) => (
                <li key={link.href}>
                  <Link
                    className="font-semibold text-foreground underline-offset-4 hover:underline"
                    href={link.href}
                  >
                    {link.label}
                  </Link>
                  <Text as="p" color="muted" size="sm">
                    {link.description}
                  </Text>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}

      <ProductPricingCTA
        cta={product.cta}
        githubUrl={product.githubUrl}
        opensAgentConnect={product.opensAgentConnect}
        pricing={product.pricing}
        status={product.status}
      />

      {relatedProducts.length > 0 && (
        <section className="max-w-6xl mx-auto pb-20">
          <Heading size="2xl" className="text-center mb-12">
            You might also like
          </Heading>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            {relatedProducts.map((relatedProduct) => (
              <Link key={relatedProduct.slug} href={`/${relatedProduct.slug}`}>
                <Card
                  isInteractive
                  className="h-full"
                  label={relatedProduct.name}
                  description={relatedProduct.tagline}
                  actions={
                    <span className="text-primary hover:underline">
                      Learn More →
                    </span>
                  }
                >
                  <div className="text-4xl mb-2">{relatedProduct.icon}</div>
                </Card>
              </Link>
            ))}
          </div>
        </section>
      )}

      <ProductFinalCTA
        cta={product.cta}
        ctaBody={product.ctaBody}
        githubUrl={product.githubUrl}
        name={product.name}
        opensAgentConnect={product.opensAgentConnect}
        status={product.status}
      />
    </PageLayout>
  );
}
