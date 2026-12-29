import {
  buildDevelopersJsonLd,
  DEVELOPERS_DESCRIPTION,
  DEVELOPERS_PATH,
  DEVELOPERS_TITLE,
} from '@data/developers.data';
import { stringifyJsonLd } from '@data/json-ld';
import { getModelPrices } from '@data/model-prices-loader';
import DevelopersContent from '@public/developers/developers-content';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';

/** The API caches prices for an hour; a changed one shows soon after. */
export const revalidate = 600;

export const generateMetadata = createPageMetadataWithCanonical(
  DEVELOPERS_TITLE,
  DEVELOPERS_DESCRIPTION,
  DEVELOPERS_PATH,
);

export default async function DevelopersPage() {
  return (
    <>
      <script type="application/ld+json">
        {stringifyJsonLd(buildDevelopersJsonLd())}
      </script>
      <DevelopersContent prices={await getModelPrices()} />
    </>
  );
}
