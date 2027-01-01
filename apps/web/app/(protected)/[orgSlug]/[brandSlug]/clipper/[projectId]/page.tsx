import StudioClipperProjectRoute from '@app/(protected)/[orgSlug]/[brandSlug]/clipper/[projectId]/StudioClipperProjectRoute';
import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import Loading from '@ui/loading/default/Loading';
import { Suspense } from 'react';
import type { StudioProjectPageProps } from '@/props/pages/page.props';

export const generateMetadata = createPageMetadata('Clipper');

export default function StudioClipperProjectPage({
  params,
}: StudioProjectPageProps) {
  return (
    <Suspense fallback={<Loading />}>
      <StudioClipperProjectRoute params={params} />
    </Suspense>
  );
}
