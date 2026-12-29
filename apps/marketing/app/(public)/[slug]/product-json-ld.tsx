import { stringifyJsonLd } from '@data/json-ld';
import type { Product } from '@data/products.data';
import { EnvironmentService } from '@services/core/environment.service';

export function buildProductPageJsonLd(product: Product, url: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    about: {
      '@type': 'Thing',
      description: product.description,
      name: product.name,
    },
    description: product.description,
    isPartOf: {
      '@type': 'WebSite',
      name: 'Genfeed',
      url: 'https://genfeed.ai',
    },
    name: product.name,
    url,
  };
}

/** The structured data of a product page, whichever component draws the page. */
export default function ProductJsonLd({ product }: { product: Product }) {
  const url = `${EnvironmentService.apps.website}/${product.slug}`;
  const productJsonLd = buildProductPageJsonLd(product, url);

  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        item: 'https://genfeed.ai',
        name: 'Home',
        position: 1,
      },
      {
        '@type': 'ListItem',
        item: `https://genfeed.ai/features`,
        name: product.category,
        position: 2,
      },
      {
        '@type': 'ListItem',
        item: `https://genfeed.ai/${product.slug}`,
        name: product.name,
        position: 3,
      },
    ],
  };

  return (
    <>
      <script type="application/ld+json">
        {stringifyJsonLd(productJsonLd)}
      </script>
      <script type="application/ld+json">
        {stringifyJsonLd(breadcrumbJsonLd)}
      </script>
    </>
  );
}
