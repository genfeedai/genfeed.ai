import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import BrandReadiness from './brand-readiness';

export const generateMetadata = createPageMetadata('Brand Readiness');

export default function BrandReadinessPage() {
  return (
    <Suspense fallback={null}>
      <BrandReadiness />
    </Suspense>
  );
}
