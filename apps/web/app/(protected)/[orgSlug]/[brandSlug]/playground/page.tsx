import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import StudioPlaygroundSkeleton from '@/features/studio/playground/components/StudioPlaygroundSkeleton';
import StudioPlayground from '@/features/studio/playground/StudioPlayground';

export const generateMetadata = createPageMetadata('Playground');

export default function StudioPlaygroundPage() {
  return (
    <Suspense fallback={<StudioPlaygroundSkeleton />}>
      <StudioPlayground />
    </Suspense>
  );
}
