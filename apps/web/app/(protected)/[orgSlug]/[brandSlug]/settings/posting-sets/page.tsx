import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import BrandPostingSets from './brand-posting-sets';

export const generateMetadata = createPageMetadata('Brand Posting Sets');

export default function BrandPostingSetsPage() {
  return (
    <Suspense fallback={null}>
      <BrandPostingSets />
    </Suspense>
  );
}
