import MotionProjectRoute from '@app/(protected)/[orgSlug]/[brandSlug]/motion/[projectId]/MotionProjectRoute';
import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import Loading from '@ui/loading/default/Loading';
import { Suspense } from 'react';
import type { StudioProjectPageProps } from '@/props/pages/page.props';

export const generateMetadata = createPageMetadata('Motion project');

export default function StudioMotionProjectPage({
  params,
}: StudioProjectPageProps) {
  return (
    <Suspense fallback={<Loading />}>
      <MotionProjectRoute params={params} />
    </Suspense>
  );
}
