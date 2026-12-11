import { fetchEventConfig } from '@web-components/christmas/christmas-api';
import { buildPrivateChristmasMetadata } from '@web-components/christmas/christmas-page-data';
import ChristmasPageFrame from '@web-components/christmas/christmas-page-frame';
import ChristmasThanks from '@web-components/christmas/christmas-thanks';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import type { Metadata } from 'next';

const copy = getChristmasCopy('en');

export const metadata: Metadata = buildPrivateChristmasMetadata(
  copy.thanks.heading,
);

interface ChristmasThanksPageProps {
  searchParams: Promise<{ session_id?: string }>;
}

export default async function ChristmasThanksPage({
  searchParams,
}: ChristmasThanksPageProps) {
  const { session_id: sessionId } = await searchParams;
  const config = await fetchEventConfig('christmas');

  return (
    <ChristmasPageFrame
      discoverLabel={copy.photos.discoverCta}
      isStandalone
      surface="thanks"
    >
      <ChristmasThanks
        config={config}
        copy={copy}
        locale="en"
        sessionId={sessionId}
      />
    </ChristmasPageFrame>
  );
}
