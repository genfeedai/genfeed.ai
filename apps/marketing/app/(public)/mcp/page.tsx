import { generateMetadata as generateProductMetadata } from '@public/[slug]/page';
import ProductJsonLd from '@public/[slug]/product-json-ld';
import { getProductBySlugCached } from '@public/[slug]/product-loader';
import McpContent from '@public/mcp/mcp-content';
import type { Metadata, ResolvingMetadata } from 'next';
import { notFound } from 'next/navigation';

const SLUG = 'mcp';

export function generateMetadata(
  _props: unknown,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  return generateProductMetadata(
    { params: Promise.resolve({ slug: SLUG }) },
    parent,
  );
}

export default async function McpPage(): Promise<React.ReactElement> {
  const product = await getProductBySlugCached(SLUG);

  if (!product) {
    notFound();
  }

  return (
    <>
      <ProductJsonLd product={product} />
      <McpContent />
    </>
  );
}
