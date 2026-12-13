import { fetchEventConfig } from '@web-components/christmas/christmas-api';
import { buildChristmasPhotosMetadata } from '@web-components/christmas/christmas-page-data';
import ChristmasPhotoLanding from '@web-components/christmas/christmas-photo-landing';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';

export const generateMetadata = buildChristmasPhotosMetadata('en');

export default async function ChristmasPhotosPage() {
  const config = await fetchEventConfig('christmas');

  return (
    <ChristmasPhotoLanding
      config={config}
      copy={getChristmasCopy('en')}
      isStandalone
      locale="en"
    />
  );
}
