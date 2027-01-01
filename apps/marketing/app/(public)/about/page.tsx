import { getModelPrices } from '@data/model-prices-loader';
import AboutContent from '@public/about/about-content';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';

/** As long as the API keeps prices: a changed one shows within about two hours. */
export const revalidate = 3600;

const ABOUT_DESCRIPTION =
  'Why we built Genfeed in the open: the team, the principles behind the content studio you run from your agent, and where the project is heading next.';

export const generateMetadata = createPageMetadataWithCanonical(
  'About Genfeed: Content Studio for Your Agent',
  ABOUT_DESCRIPTION,
  '/about',
);

export default async function AboutPage() {
  return <AboutContent prices={await getModelPrices()} />;
}
