import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import DiscoveryNews from './discovery-news';

export const generateMetadata = createPageMetadata('News');

export default function DiscoveryNewsPage() {
  return (
    <Suspense fallback={null}>
      <DiscoveryNews />
    </Suspense>
  );
}
