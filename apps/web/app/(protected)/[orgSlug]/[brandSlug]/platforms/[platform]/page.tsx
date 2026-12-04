import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import type { BrandPlatformHomePageProps } from '@/props/pages/page.props';
import PlatformHomeRoute from './PlatformHomeRoute';

export const generateMetadata = createPageMetadata('Platform home');

export default function BrandPlatformHomePage(
  _props: BrandPlatformHomePageProps,
) {
  return (
    <Suspense fallback={null}>
      <PlatformHomeRoute />
    </Suspense>
  );
}
