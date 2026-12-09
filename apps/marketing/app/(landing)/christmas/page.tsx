import { fetchEventConfig } from '@web-components/christmas/christmas-api';
import ChristmasLanding from '@web-components/christmas/christmas-landing';
import { buildChristmasMetadata } from '@web-components/christmas/christmas-page-data';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';

export const generateMetadata = buildChristmasMetadata('en');

export default async function ChristmasPage() {
  const config = await fetchEventConfig('christmas');

  return (
    <ChristmasLanding
      config={config}
      copy={getChristmasCopy('en')}
      isStandalone
      locale="en"
    />
  );
}
