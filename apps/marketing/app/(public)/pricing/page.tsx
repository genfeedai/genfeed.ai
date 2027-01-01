import { getModelPrices } from '@data/model-prices-loader';
import PricingContent from '@public/pricing/pricing-content';
import {
  buildPricingJsonLdScript,
  buildPricingMetadata,
} from './pricing-page-data';

/** As long as the API keeps prices: a changed one shows within about two hours. */
export const revalidate = 3600;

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
