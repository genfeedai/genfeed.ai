import { getModelPrices } from '@data/model-prices-loader';
import PricingContent from '@public/pricing/pricing-content';
import {
  buildPricingJsonLdScript,
  buildPricingMetadata,
} from './pricing-page-data';

/** The API caches prices for an hour; a changed one shows soon after. */
export const revalidate = 600;

export { buildPricingJsonLd } from './pricing-page-data';

export const generateMetadata = buildPricingMetadata('en');

export default async function Pricing() {
  return (
    <>
      <script type="application/ld+json">
        {buildPricingJsonLdScript('en')}
      </script>
      <PricingContent prices={await getModelPrices()} />
    </>
  );
}
