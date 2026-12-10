import { fetchEventConfig } from '@web-components/christmas/christmas-api';
import { buildPrivateChristmasMetadata } from '@web-components/christmas/christmas-page-data';
import ChristmasPageFrame from '@web-components/christmas/christmas-page-frame';
import ChristmasPhotos from '@web-components/christmas/christmas-photos';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import type { Metadata } from 'next';

const copy = getChristmasCopy('en');

export const metadata: Metadata = buildPrivateChristmasMetadata(
  copy.photos.heading,
);

// A private link: rendered per request, never cached or prerendered.
export const dynamic = 'force-dynamic';

interface ChristmasPhotosPageProps {
  params: Promise<{ token: string }>;
}

export default async function ChristmasPhotosPage({
  params,
}: ChristmasPhotosPageProps) {
  const { token } = await params;
  const config = await fetchEventConfig('christmas');

  return (
    <ChristmasPageFrame
      discoverLabel={copy.photos.discoverCta}
      isStandalone
      surface="photos"
    >
      <ChristmasPhotos config={config} copy={copy} locale="en" token={token} />
    </ChristmasPageFrame>
  );
}
