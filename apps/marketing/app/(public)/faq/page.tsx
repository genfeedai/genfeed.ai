import FAQContent from '@public/faq/faq-content';
import type { Metadata, ResolvingMetadata } from 'next';
import { buildFaqJsonLd, buildFaqMetadata } from './faq-page-data';

export async function generateMetadata(
  _params: unknown,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const previousImages = (await parent).openGraph?.images || [];

  return buildFaqMetadata('en', previousImages);
}

export default function FAQPage() {
  return (
    <>
      <script type="application/ld+json">{buildFaqJsonLd('en')}</script>
      <FAQContent />
    </>
  );
}
