import PricingContent from '@public/pricing/pricing-content';
import {
  buildPricingJsonLdScript,
  buildPricingMetadata,
} from './pricing-page-data';

export { buildPricingJsonLd } from './pricing-page-data';

export const generateMetadata = buildPricingMetadata('en');

export default function Pricing() {
  return (
    <>
      <script type="application/ld+json">
        {buildPricingJsonLdScript('en')}
      </script>
      <PricingContent />
    </>
  );
}
