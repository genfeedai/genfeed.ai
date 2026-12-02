import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import BrandRssSources from './brand-rss-sources';

export const generateMetadata = createPageMetadata('Brand RSS Sources');

export default function BrandRssSourcesPage() {
  return (
    <Suspense fallback={null}>
      <BrandRssSources />
    </Suspense>
  );
}
