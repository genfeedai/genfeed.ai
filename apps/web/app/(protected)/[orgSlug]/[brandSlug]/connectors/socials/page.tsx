import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import BrandSocials from './brand-socials';

export const generateMetadata = createPageMetadata('Brand Socials');

export default function BrandSocialsPage() {
  return (
    <Suspense fallback={null}>
      <BrandSocials />
    </Suspense>
  );
}
