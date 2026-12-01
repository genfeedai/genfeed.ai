import { stringifyJsonLd } from '@data/json-ld';
import HomeContent from '@public/(home)/home-content';
import {
  buildHomeJsonLd,
  buildHomeMetadata,
} from '@public/(home)/home-page-data';
import HomeProof from '@web-components/home/_proof';
import type { Metadata, ResolvingMetadata } from 'next';

export async function generateMetadata(
  _params: unknown,
  _parent: ResolvingMetadata,
): Promise<Metadata> {
  return buildHomeMetadata('en');
}

export default function HomePage() {
  return (
    <>
      <script type="application/ld+json">
        {stringifyJsonLd(buildHomeJsonLd('en'))}
      </script>
      <HomeContent proof={<HomeProof />} />
    </>
  );
}
