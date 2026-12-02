import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import BrandLinks from './brand-links';

export const generateMetadata = createPageMetadata('Brand Links');

export default function BrandLinksPage() {
  return (
    <Suspense fallback={null}>
      <BrandLinks />
    </Suspense>
  );
}
